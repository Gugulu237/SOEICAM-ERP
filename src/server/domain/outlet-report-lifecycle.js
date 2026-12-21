import {businessDate} from '../../lib/business-date.js';
import {assignedOnDate} from '../../lib/hotesse-assignments.js';
import {readReportingLocation} from './customer-hotesse.js';
import {requestFingerprint} from './commercial-request.js';
import {readRecords} from './commercial-workspace.js';
import {loadOutletStock} from './outlet-stock.js';
import {validateOutletDailyReport,OUTLET_ISSUES,needsLegacySalesConfirmation} from './outlet-rules.js';
import {outletSalesAllocation,reviewDailySales} from './outlet-sales-allocation.js';

const changed=()=>Error('This report changed. Reopen it to see the latest version.');
const reference=key=>typeof key==='string' && /^[a-f0-9-]{36}$/i.test(key);
const text=(value,max=2000)=>typeof value==='string'?value.trim().slice(0,max):'';
const pick=(row,keys)=>Object.fromEntries(keys.filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]));
const snapshotFields=['report_type','revision','status','location_id','visit_date','employee_id','employee_name','lines','sales_total','commission_allocations','commission_employee_ids','reviewed_by','reviewed_at','review_notes','sales_confirmed_by','sales_confirmed_at','notes','proof_file_uris','marketing_feedback','return_reason','recorded_at','report_sequence','has_concerns'];
const snapshot=row=>row?pick(row,snapshotFields):null;
const actionNames={saveOutletVisitDraft:'save_draft',submitOutletVisit:'submit',returnOutletVisit:'return',reviewOutletVisit:'confirm'};

export function staffOutletReport(row,employeeId){
  const scoped=value=>{
    if(!value)return value;
    const result={...value};
    for(const key of ['request_fingerprint','commission_employee_ids','last_confirmed_employee_ids','report_action_keys','stock_observation'])delete result[key];
    if(result.commission_allocations)result.commission_allocations=result.commission_allocations.filter(a=>a.employee_id===employeeId);
    return result;
  };
  const result=scoped(row);
  if(result.last_confirmed)result.last_confirmed=scoped(result.last_confirmed);
  if(result.revision_history)result.revision_history=result.revision_history.map(({request_key,request_fingerprint,...event})=>({...event,before:scoped(event.before),after:scoped(event.after)}));
  return result;
}

function checkDate(value,today){
  const day=value??today;
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||day>today)throw Error('Choose a valid reporting date on or before today.');
  return day;
}
function assigned(location,id,date,today){
  if(!location || location.is_active===false || !assignedOnDate(location,id,today) || !assignedOnDate(location,id,date))throw Error('This active outlet is not assigned to you for the selected date.');
}
function version(report,body,requireId=true){
  if((requireId&&body.reportId!==report.id) || Number(body.revision)!==Number(report.revision||0) || body.revision==null)throw changed();
}
function requestKey(body){
  if(!reference(body.requestKey))throw Error('Invalid report reference');
  return body.requestKey;
}
function fingerprint(body){
  return requestFingerprint([body.action,body.locationId,body.visitDate,body.reportId,body.revision,body.snapshotKey,body.lines,body.prices,body.notes||'',body.fileUris||[],body.marketingFeedback||'',body.correctionReason||'']);
}
function replay(report,body,user){
  if(!body.requestKey)return false;
  const old=report?.revision_history?.find(event=>event.request_key===body.requestKey && event.actor_id===user.id);
  if(!old)return false;
  if(old.request_fingerprint!==fingerprint(body))throw Error('This report reference is already used. Reopen the form.');
  return true;
}
async function ensureUniqueRequest(svc,user,body,report){
  if(!body.requestKey)return;
  const key=user.id+'/'+body.requestKey;
  const used=await readRecords(svc.entities.OutletVisit,{$or:[{report_action_keys:{$in:[key]}},{recorded_by:user.id,request_key:body.requestKey}]});
  if(used.some(row=>row.id!==report?.id && (row.report_action_keys?.includes(key)||(row.recorded_by===user.id&&row.request_key===body.requestKey))))throw Error('This report reference is already used. Reopen the form.');
}
async function writeRevision(svc,prior,values,user,body,reason){
  const revision=Number(prior?.revision||0)+1,at=new Date().toISOString();
  const after={...prior,...values,revision},event={action:actionNames[body.action],revision,actor_id:user.id,actor_name:user.full_name||user.name||user.email||user.id,at,reason,
    from_status:prior?.status||null,to_status:after.status,before:snapshot(prior),after:snapshot(after),
    ...(body.requestKey&&{request_key:body.requestKey,request_fingerprint:fingerprint(body)})};
  const patch={...values,revision,...(body.requestKey&&{report_action_keys:[...(prior?.report_action_keys||[]),user.id+'/'+body.requestKey]}),revision_history:[...(prior?.revision_history||[]),event]};
  const visits=svc.entities.OutletVisit;
  if(!prior){
    const saved=(await visits.upsert([patch],{key:['location_id','visit_date','report_type'],updateExisting:false})).records[0];
    if(saved.request_key!==body.requestKey || saved.employee_id!==patch.employee_id || !replay(saved,body,user))throw changed();
    return saved;
  }
  const update=await visits.updateMany({id:prior.id,revision:prior.revision??{$exists:false},status:prior.status},{$set:patch});
  if(update?.modifiedCount===0)throw changed();
  const saved=await visits.get(prior.id);
  if(saved.revision!==revision)throw changed();
  return saved;
}

// Once a worker leaves a point, its live inventory and deliveries are no
// longer visible. Their own dated report is a separate, frozen source.
function archivedContext(report,today){
  const saved=new Map((report.lines||[]).map(line=>[line.product_id,line]));
  const products=(report.report_catalog||[...saved.values()].map(line=>({
    id:line.product_id,name:line.product_name,flavor:line.flavor,size:line.size,image_url:line.image_url,
    storage_unit:line.unit,opening_quantity:line.opening_quantity,cumulative_supplied:line.cumulative_supplied,
    supplied_quantity:line.delivered_to_branch_quantity,retail_price:line.observed_price,price_source:line.price_source||'report',
  }))).map(product=>{
    const line=saved.get(product.id),price=line?.observed_price??product.retail_price??null,origin=line?.price_source||product.price_origin||product.price_source;
    return {...product,retail_price:price,price_origin:origin,price_source:origin==='manual'||!price?'manual':'report'};
  });
  const location={id:report.location_id,name:report.location_name,customer_id:report.customer_id,customer_name:report.customer_name,
    parent_customer_name:report.parent_customer_name||'',assigned_hotesse_ids:[report.employee_id],is_active:true};
  const stock={products,report_sequence:report.report_sequence||0,deliveries:[],daily_report_submitted:false,
    snapshot_key:requestFingerprint([report.id,report.revision||0,products])};
  return {location,stock,date:report.visit_date,today,report,historicalOnly:true};
}

async function context(svc,employee,body){
  const today=businessDate(),date=checkDate(body.visitDate,today);
  const location=await readReportingLocation(svc,body.locationId);
  const current=location?.assigned_hotesse_ids?.includes(employee.id) && assignedOnDate(location,employee.id,today) && assignedOnDate(location,employee.id,date);
  if(!current){
    if(typeof body.reportId==='string' && body.reportId.length<=256 && body.reportId){
      const own=await svc.entities.OutletVisit.get(body.reportId);
      if(own?.id===body.reportId && own.report_type==='daily_sales' && own.employee_id===employee.id && own.location_id===body.locationId && own.visit_date===date)return archivedContext(own,today);
    }
    throw Error('This active outlet is not assigned to you for the selected date.');
  }
  const customer=await svc.entities.Customer.get(location.customer_id);
  if(!customer || customer.is_active===false || customer.customer_removed_at)throw Error('Choose an active registered customer');
  const existing=(await readRecords(svc.entities.OutletVisit,{location_id:location.id,visit_date:date,report_type:'daily_sales'})).find(row=>row.location_id===location.id && row.visit_date===date && row.report_type==='daily_sales');
  if(body.reportId && existing?.id!==body.reportId)throw changed();
  const stock=await loadOutletStock(svc,location,date,{excludeDailyId:existing?.id,reportPrices:true});
  // An incomplete draft can omit a product. Keep its previously captured ERP
  // price available when the reporter returns to it after a catalogue change.
  const stored=new Map();
  for(const version of [...(existing?.revision_history||[]).map(event=>event.after),existing]){
    for(const line of version?.lines||[])if(Number(line.observed_price)>0)stored.set(line.product_id,line);
  }
  const products=stock.products.map(product=>{
    const old=stored.get(product.id),savedPrice=Number(old?.observed_price)>0?Number(old.observed_price):null;
    const {erp_price,...fields}=product;
    const manual=savedPrice && old.price_source==='manual' && !erp_price;
    return {...fields,retail_price:savedPrice??erp_price??null,price_source:savedPrice&&!manual?'report':erp_price?'erp':'manual',price_origin:savedPrice?old.price_source||'report':erp_price?'erp':'manual'};
  });
  const parent=customer.parent_id?await svc.entities.Customer.get(customer.parent_id):null;
  const point={...pick(location,['id','name','customer_id','assigned_hotesse_ids','customer_reporting_point','is_active']),
    customer_name:customer.business_name,parent_customer_name:parent?.business_name||''};
  return {location:point,stock:{...stock,products},report:existing,date,today};
}

function pricedLines(body,products){
  if(!Array.isArray(body.lines)||body.lines.length>50)throw Error('Choose the supplied products for this report.');
  const catalog=new Map(products.map(product=>[product.id,product])),seen=new Set();
  return body.lines.map(input=>{
    const product=catalog.get(input?.product_id);
    if(!product||seen.has(product.id))throw Error('Choose each supplied product once.');seen.add(product.id);
    const fixed=product.price_source!=='manual' && Number(product.retail_price)>0;
    if(fixed && input.observed_price!=null && input.observed_price!=='' && Number(input.observed_price)!==Number(product.retail_price))throw Error('The selling price changed. Reopen the report to check the ERP price.');
    return {...pick(input,['product_id','sold_quantity','damaged_quantity','quantity','issue']),observed_price:fixed?product.retail_price:input.observed_price??product.retail_price??'',price_source:product.price_origin,flavor:product.flavor||'',size:product.size||'',delivered_to_branch_quantity:product.supplied_quantity};
  });
}
function draftValues(lines,body,products){
  const catalog=new Map(products.map(product=>[product.id,product]));
  const files=body.fileUris||[];
  if(!Array.isArray(files)||files.length>5||files.some(f=>typeof f!=='string'||!f.startsWith('private/')||f.length>2000))throw Error('Attach up to five valid private photos');
  let cents=0,priced=true;
  const draftLines=lines.map(input=>{
    const line={...input,product_name:catalog.get(input.product_id).name,unit:catalog.get(input.product_id).unit_of_measure||catalog.get(input.product_id).storage_unit};
    for(const key of ['sold_quantity','damaged_quantity','quantity','observed_price']){
      const value=line[key];
      if(value==null||value===''){line[key]=null;continue;}
      if(!['number','string'].includes(typeof value)||!String(value).trim()||!Number.isFinite(Number(value))||Number(value)<0||Number(value)>1e9)throw Error('Enter a valid non-negative quantity or price.');
      line[key]=Number(value);
    }
    if(!Object.hasOwn(OUTLET_ISSUES,line.issue||'none'))throw Error('Choose a valid stock concern');
    line.sales_value=line.sold_quantity==null || (line.sold_quantity>0 && !line.observed_price)?null:Math.round(line.sold_quantity*(line.observed_price||0)*100)/100;
    if(line.sales_value==null)priced=false;else cents+=Math.round(line.sales_value*100);
    return line;
  });
  if(!Number.isSafeInteger(cents))throw Error('The reported sales amount is too large');
  return {lines:draftLines,sales_total:priced?cents/100:null,notes:text(body.notes),proof_file_uris:files,marketing_feedback:text(body.marketingFeedback),has_concerns:false};
}
async function verifyLaterSales(svc,location,date,lines){
  // Published later counts are independent physical observations. Before each
  // product's next count, later recorded sales still have to fit the revised stock.
  const later=await readRecords(svc.entities.OutletVisit,{location_id:location.id,visit_date:{$gt:date},report_type:{$in:['daily_sales','retail_sale','delivery_shelf_check']}});
  const balances=new Map(lines.map(line=>[line.product_id,{available:Math.min(line.quantity,line.expected_closing),supplied:line.cumulative_supplied}]));
  const grouped=new Map();
  for(const row of later.filter(row=>row.visit_date>date && row.location_id===location.id).sort((a,b)=>a.visit_date.localeCompare(b.visit_date)||Number(a.report_sequence||0)-Number(b.report_sequence||0))){
    const effective=['draft','returned'].includes(row.status)?row.stock_observation:row;
    if(!effective)continue;
    for(const line of effective.lines||[]){
      if(!balances.has(line.product_id))continue;
      const key=row.visit_date+'|'+line.product_id;
      const day=grouped.get(key)||{id:line.product_id,retail:0,daily:0,counted:false};
      day.supplied=line.cumulative_supplied;
      if(row.report_type==='retail_sale')day.retail+=Number(line.sold_quantity);
      if(row.report_type==='daily_sales')day.daily=Number(line.sold_quantity)+Number(line.damaged_quantity||0);
      if(row.report_type!=='retail_sale')day.counted=true;
      grouped.set(key,day);
    }
  }
  for(const day of grouped.values()){
    const balance=balances.get(day.id);if(!balance)continue;
    const remaining=balance.available+Number(day.supplied)-balance.supplied-Math.max(day.retail,day.daily);
    if(!Number.isFinite(remaining)||remaining< -0.0005)throw Error('Later sales exceed the revised stock. Check the later report before submitting this correction.');
    if(day.counted)balances.delete(day.id);else balances.set(day.id,{available:remaining,supplied:Number(day.supplied)});
  }
}
export async function employeeDailyReport(svc,user,employee,body){
  if(!employee || employee.employee_removed_at || (employee.status&&employee.status!=='active'))throw Error('An active linked Hotesse account is required');
  if(body.action!=='prepareOutletVisit')requestKey(body);
  const {location,stock,report,date,today,historicalOnly=false}=await context(svc,employee,body);
  const locked=Boolean(report && report.employee_id!==employee.id);
  if(body.action==='prepareOutletVisit')return {location,products:stock.products,snapshotKey:stock.snapshot_key,visitDate:date,historicalOnly,deliveries:stock.deliveries,report:report&&!locked?staffOutletReport(report,employee.id):null,locked};
  await ensureUniqueRequest(svc,user,body,report);
  if(locked)throw Error('Another assigned employee is already preparing the daily report for this point.');
  if(replay(report,body,user))return {report:staffOutletReport(report,employee.id),reused:true};
  if(report){
    if(!report.revision && !report.revision_history && report.request_key===body.requestKey && body.action==='submitOutletVisit' && !body.reportId)return {report:staffOutletReport(report,employee.id),reused:true};
    version(report,body);if(report.status==='submitted')throw Error('This report is awaiting review.');
  }else if(body.reportId || Number(body.revision||0)!==0)throw changed();
  const isDraft=body.action==='saveOutletVisitDraft';
  const reason=text(body.correctionReason)||report?.correction_reason||'';
  if(report?.status==='reviewed'&&!text(body.correctionReason))throw Error('Explain why the confirmed report needs a correction.');
  if(historicalOnly && stock.products.some(product=>!Number.isFinite(product.opening_quantity)||!Number.isFinite(product.cumulative_supplied)))throw Error('The original report is missing its stock quantities. Ask management to review it.');
  const lines=pricedLines(body,stock.products);
  let values;
  if(isDraft)values=draftValues(lines,body,stock.products);
  else{
    values=validateOutletDailyReport({...body,lines},location,employee,stock);
    values.lines=values.lines.map((line,i)=>({...line,...pick(lines[i],['flavor','size','price_source','delivered_to_branch_quantity'])}));
    const retail=await readRecords(svc.entities.OutletVisit,{location_id:location.id,visit_date:date,report_type:'retail_sale'});
    Object.assign(values,outletSalesAllocation(values.lines,employee,retail.filter(row=>row.report_type==='retail_sale')));
    if(date<today)await verifyLaterSales(svc,location,date,values.lines);
  }
  if(!historicalOnly)assigned(await readReportingLocation(svc,location.id),employee.id,date,today);
  const now=new Date().toISOString();
  const report_catalog=stock.products.map(product=>pick(product,['id','name','flavor','size','image_url','unit_of_measure','storage_unit','opening_quantity','display_quantity','cumulative_supplied','supplied_quantity','retail_price','price_source','price_origin','today_sold_quantity']));
  const next={...values,report_catalog,report_type:'daily_sales',informational_only:true,employee_id:employee.id,employee_name:employee.full_name,
    customer_id:location.customer_id,customer_name:location.customer_name,parent_customer_name:location.parent_customer_name,
    location_id:location.id,location_name:location.name,visit_date:date,recorded_at:report?.recorded_at||now,recorded_by:report?.recorded_by||user.id,
    request_key:report?.request_key||body.requestKey,report_sequence:report?.report_sequence||stock.report_sequence+1,status:isDraft?'draft':'submitted',
    correction_reason:reason,return_reason:'',reviewed_by:null,reviewed_at:null,review_notes:''};
  if(report?.status==='reviewed'){
    const last=snapshot(report);
    if(!last.commission_allocations && !needsLegacySalesConfirmation(report))Object.assign(last,await reviewDailySales(svc,report));
    next.last_confirmed={...last,id:report.id};
    next.last_confirmed_employee_ids=last.commission_employee_ids||[report.employee_id];
  }
  if(isDraft){
    next.commission_allocations=[];next.commission_employee_ids=[];
    next.stock_observation=report?.stock_observation||(['reviewed','submitted'].includes(report?.status)?snapshot(report):null);
  }else next.stock_observation=snapshot(next);
  const saved=await writeRevision(svc,report,next,user,body,reason);
  return {report:staffOutletReport(saved,employee.id)};
}

export async function decideDailyReport(svc,user,employee,report,body){
  const returning=body.action==='returnOutletVisit',legacy=needsLegacySalesConfirmation(report);
  if(body.requestKey){requestKey(body);await ensureUniqueRequest(svc,user,body,report);}
  if(replay(report,body,user))return {report,reused:true};
  if(!returning && report.status==='reviewed' && !legacy)return {report,reused:true};
  if(report.status!=='submitted' && !(legacy&&!returning))throw changed();
  if(report.revision_history?.some(event=>event.action==='return'||event.from_status==='reviewed') || body.revision!=null)version(report,body,false);
  if(report.recorded_by===user.id || (employee?.id && report.employee_id===employee.id))throw Error('A different reviewer must confirm this report.');
  const notes=text(body.notes);
  if(returning && !notes)throw Error('Enter a reason for returning this report.');
  const at=new Date().toISOString();
  let values;
  if(returning)values={status:'returned',return_reason:notes,returned_by:user.id,returned_at:at,stock_observation:report.stock_observation||snapshot(report)};
  else{
    const sales=await reviewDailySales(svc,report,body.prices);
    values=legacy?{...sales,sales_confirmed_by:user.id,sales_confirmed_at:at,sales_confirmation_notes:notes}:{...sales,status:'reviewed',reviewed_by:user.id,reviewed_at:at,review_notes:notes,return_reason:''};
    values.last_confirmed={...snapshot({...report,...values,revision:Number(report.revision||0)+1}),id:report.id};
    values.last_confirmed_employee_ids=sales.commission_employee_ids;
  }
  return {report:await writeRevision(svc,report,values,user,body,notes)};
}
