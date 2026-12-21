import {fieldCompensation,hotesseEarnings} from '../../lib/field-compensation.js';
import {businessDate} from '../../lib/business-date.js';
import {monthEnd} from '../../lib/asset-schedule.js';
import {readRecords} from './commercial-workspace.js';
import {employeeCommissionReport} from './customer-commission-report.js';

import {outletSalesAllocation} from './outlet-sales-allocation.js';

const pointDay=row=>row.visit_date+'/'+row.location_id;
async function outletVisitsAt(stores,rows,filter){
  const keys=new Map(rows.filter(row=>row.location_id).map(row=>[pointDay(row),{location_id:row.location_id,visit_date:row.visit_date}]));
  const points=[...keys.values()],visits=[];
  for(let offset=0;offset<points.length;offset+=100)
    visits.push(...await readRecords(stores.OutletVisit,{...filter,$or:points.slice(offset,offset+100)}));
  return visits;
}
async function confirmedReports(stores,ids,period){
  const visit_date={$gte:period.from,$lte:period.to};
  const closingFilter={report_type:'daily_sales',status:{$in:['reviewed','submitted','draft','returned']}};
  const [closings,ownRetail]=await Promise.all([
    readRecords(stores.OutletVisit,{...closingFilter,visit_date,$or:[{employee_id:{$in:ids}},{commission_employee_ids:{$in:ids}},{last_confirmed_employee_ids:{$in:ids}}]}),
    readRecords(stores.OutletVisit,{report_type:'retail_sale',visit_date,employee_id:{$in:ids}}),
  ]);
  // Before per-employee allocations were saved, only the closer's identity
  // appeared on the report. Intraday reports identify the other contributors.
  const known=new Set(closings.map(pointDay));
  const missing=ownRetail.filter(row=>!known.has(pointDay(row)));
  const legacy=await outletVisitsAt(stores,missing,closingFilter);
  const all=[...closings,...legacy];
  const withoutShares=all.filter(row=>!Object.hasOwn(row,'commission_allocations')||row.last_confirmed&&!Object.hasOwn(row.last_confirmed,'commission_allocations'));
  const retailByPoint=new Map();
  for(const row of await outletVisitsAt(stores,withoutShares,{report_type:'retail_sale'})){
    const key=pointDay(row),retail=retailByPoint.get(key)||[];
    retail.push(row);retailByPoint.set(key,retail);
  }
  function shares(row){
    const retail=retailByPoint.get(pointDay(row));
    if(!retail||Object.hasOwn(row,'commission_allocations'))return row;
    try{return {...row,...outletSalesAllocation(row.lines,{id:row.employee_id,full_name:row.employee_name},retail)};}
    catch{return {...row,commission_allocations:null};}
  }
  return all.map(row=>{
    const current=shares(row);
    if(row.status==='reviewed'||!row.last_confirmed)return current;
    const previous=shares({id:row.id,report_type:'daily_sales',location_id:row.location_id,visit_date:row.visit_date,employee_id:row.employee_id,...row.last_confirmed});
    return {...current,last_confirmed:previous};
  });
}

export async function fieldEarnings(stores,employees,period,{includeSources=false}={}){
  const agents=[],hosts=[],result=new Map();
  for(const employee of employees){
    const plan=fieldCompensation(employee);
    if(plan?.basis==='acquired_revenue')agents.push(employee);
    if(plan?.basis==='confirmed_reports')hosts.push(employee);
  }
  const ids=hosts.map(employee=>employee.id);
  const [commercial,reports]=await Promise.all([
    agents.length?employeeCommissionReport(stores,agents,period,agents.length===1?agents[0].id:''):null,
    hosts.length?confirmedReports(stores,ids,period):[],
  ]);
  const sales=new Map(commercial?.result.agents.map(row=>[row.id,row])||[]);
  const sourcesByAgent=new Map();
  if(includeSources)for(const sale of commercial?.result.sales||[]){
    if(!sale.eligible_for_commission)continue;
    const sources=sourcesByAgent.get(sale.agent_id)||[];
    sources.push({source_key:sale.id,type:sale.is_reversal?'sale_credit':sale.source==='Invoice'?'invoice':'field_sale',
      document_id:sale.document_id,reference:sale.document_number,date:sale.date,original_date:sale.original_date,
      journal_id:sale.journal_id,journal_reference:sale.journal_reference,original_journal_id:sale.original_journal_id,vat_journal_id:sale.vat_journal_id,
      employee_id:sale.agent_id,salesperson_id:sale.salesperson_id||'',salesperson_name:sale.salesperson_name||'',
      customer_id:sale.customer_id,customer_name:sale.customer_name||'',acquisition_customer_id:sale.acquisition_customer_id||sale.customer_id,
      location_id:sale.location_id||'',location_name:sale.location_name||'',
      document_amount:sale.total,eligible_amount:sale.net});
    sourcesByAgent.set(sale.agent_id,sources);
  }
  for(const employee of agents){
    const row=sales.get(employee.id);
    if(row.configuration_error)throw Error(row.configuration_error);
    const plan=fieldCompensation(employee),commission=Math.max(0,row.commission_estimate);
    result.set(employee.id,{...plan,eligible_sales:row.eligible_net_sales,commission,count:row.sales_count,
      estimated_total:Math.round((plan.base_salary+commission)*100)/100,...(includeSources?{sources:sourcesByAgent.get(employee.id)||[]}:{})});
  }
  for(const employee of hosts)result.set(employee.id,hotesseEarnings(employee,reports,{includeSources}));
  return result;
}

export async function employeeEarningsForPeriod(stores,employee,period){
  const month=period.from.slice(0,7);
  const fullMonth=period.from===month+'-01' && period.to===[monthEnd(month),businessDate()].sort()[0];
  if(fullMonth){
    const runs=await readRecords(stores.PayrollRun,{period_name:month,status:'posted'});
    if(runs.length>1)throw Error('Reconcile duplicate payroll runs for this month.');
    if(runs.length){
      const lines=await readRecords(stores.PayrollLine,{payroll_id:runs[0].id,employee_id:employee.id});
      if(lines.length>1)throw Error('Reconcile duplicate payslips for this employee.');
      if(lines.length){
        const line=lines[0],saved=line.sales_earnings,gross=Number(line.gross_pay);
        const sourceKeys=['source_key','type','document_id','reference','date','eligible_amount','customer_name','location_name','revision','journal_reference'];
        const sources=Array.isArray(saved?.sources)?saved.sources.filter(source=>source.employee_id===employee.id).map(source=>Object.fromEntries(sourceKeys.filter(key=>Object.hasOwn(source,key)).map(key=>[key,source[key]]))):null;
        return {basis:saved?.basis||fieldCompensation(employee)?.basis,base_salary:Number(line.base_salary),
          commission_rate_percent:saved?.commission_rate_percent??null,eligible_sales:saved?.eligible_sales??null,
          commission:saved?.commission??null,count:saved?.count??null,pending_count:null,pending_sales:null,
          finalized:true,sources,estimated_total:gross,finalized_gross:gross,performance_pay:Number(line.variable_pay||0)};
      }
    }
  }
  const current=(await fieldEarnings(stores,[employee],period)).get(employee.id);
  return current?{...current,finalized:false}:null;
}
