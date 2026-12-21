import {normalizeRole} from '../server/domain/roles.js';

const plans={
  hotesse:{base_salary:30000,basis:'confirmed_reports'},
  commercial:{base_salary:75000,basis:'acquired_revenue'},
};

export function fieldCompensation(employee,templateRole=employee?.access_template){
  const plan=plans[normalizeRole(templateRole)||normalizeRole(employee?.role)];
  if(!plan)return null;
  const rate=employee.commission_rate_percent;
  return {...plan,base_salary:Number(employee.base_salary)||plan.base_salary,
    commission_rate_percent:rate==null||rate===''?5:Number(rate)};
}

export function percentageCents(cents,rate){
  if(!Number.isSafeInteger(cents)||!Number.isFinite(rate)||rate<0||rate>100)throw Error('Invalid commission amount or rate.');
  const [coefficient,exponentText='0']=String(rate).toLowerCase().split('e');
  const [whole,fraction='']=coefficient.split('.');
  const power=fraction.length-Number(exponentText);
  const numerator=BigInt(whole+fraction)*(power<0?10n**BigInt(-power):1n);
  const denominator=100n*(power>0?10n**BigInt(power):1n);
  return Number((cents<0?-1n:1n)*((BigInt(Math.abs(cents))*numerator+denominator/2n)/denominator));
}

function cents(value){
  if(!['string','number'].includes(typeof value)||!String(value).trim()||!Number.isFinite(Number(value))||Number(value)<0)return null;
  const n=Math.round(Number(value)*100);
  return Number.isSafeInteger(n)&&n/100===Number(value)?n:null;
}

export function reportedRetailCents(report){
  if(report.report_type!=='daily_sales')return null;
  const total=cents(report.sales_total);
  if(total==null||!report.lines?.length)return null;
  let lineTotal=0;
  for(const line of report.lines){
    const amount=cents(line.sales_value),quantity=Number(line.sold_quantity);
    if(amount==null||!['number','string'].includes(typeof line.sold_quantity)||!String(line.sold_quantity).trim()||!Number.isFinite(quantity)||quantity<0||
      (quantity>0&&!(Number(line.observed_price)>0))||
      amount!==Math.round(quantity*Number(line.observed_price||0)*100))return null;
    lineTotal+=amount;
  }
  return lineTotal===total?total:null;
}

function reportShare(report,employeeId){
  const total=reportedRetailCents(report);
  if(total===null)return null;
  if(!Object.hasOwn(report,'commission_allocations'))return report.employee_id===employeeId?total:null;
  if(!Array.isArray(report.commission_allocations))return null;
  const seen=new Set();
  let allocated=0,share=null;
  for(const part of report.commission_allocations){
    const amount=cents(part?.sales_total);
    if(!part?.employee_id||seen.has(part.employee_id)||amount==null)return null;
    seen.add(part.employee_id);
    allocated+=amount;
    if(part.employee_id===employeeId)share=amount;
  }
  return allocated===total?share:null;
}

export function hotesseEarnings(employee,reports,{includeSources=false}={}){
  const plan=fieldCompensation(employee),seen=new Set(),sources=[];
  let total=0,count=0,pending=0,pendingCount=0;
  for(const row of reports){
    if(!row.id||seen.has(row.id))continue;
    seen.add(row.id);
    if(row.status==='submitted'){
      const share=reportShare(row,employee.id);
      if(share!==null){pending+=share;pendingCount++;}
    }
    const report=row.status==='reviewed'?row:row.last_confirmed;
    if(!report||!report.reviewed_by||!report.reviewed_at)continue;
    const share=reportShare(report,employee.id);
    if(share===null)continue;
    total+=share;count++;
    if(includeSources)sources.push({
      source_key:'OutletVisit:'+row.id,type:'daily_report',document_id:row.id,reference:row.report_number||row.id,
      date:row.visit_date,revision:report.revision||0,confirmed_by:report.reviewed_by,confirmed_at:report.reviewed_at,
      location_id:row.location_id||'',location_name:report.location_name||row.location_name||'',
      customer_id:row.customer_id||'',customer_name:report.customer_name||row.customer_name||'',
      employee_id:employee.id,document_amount:report.sales_total,eligible_amount:share/100,
    });
  }
  const commission=percentageCents(total,plan.commission_rate_percent)/100;
  return {...plan,eligible_sales:total/100,commission,count,estimated_total:Math.round((plan.base_salary+commission)*100)/100,
    ...(includeSources?{sources:sources.sort((a,b)=>a.date.localeCompare(b.date)||a.source_key.localeCompare(b.source_key))}
      :{pending_sales:pending/100,pending_count:pendingCount})};
}
