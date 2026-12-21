import {fieldCompensation,percentageCents} from '../../lib/field-compensation.js';
import {customerAcquisitionOwner as owner,commissionSaleOwner} from '../../lib/customer-acquisition.js';
import {businessDate} from '../../lib/business-date.js';
import {accountingPeriodRange} from '../../lib/accounting-period.js';
import {canViewAllCommercialReports} from '../../lib/operations-access.js';
import {isOpeningRecord} from '../../lib/opening-records.js';
import {requireStaff} from './field-ops.js';
import {readRecords} from './commercial-workspace.js';
import {principalRole,ROLE_KEYS} from './roles.js';
import {journalCents,journalDate,checkedJournalLines,journalPayload,ledgerStatuses} from './journal-validation.js';
import {INVOICE_VAT_CORRECTION_TYPE,invoiceVatEffectiveLines,verifyInvoiceVatCorrection} from './invoice-vat-correction-evidence.js';

export const CUSTOMER_COMMISSION_ACTIONS=['customerCommissions'];
const invoiceStatuses=['posted','partially_paid','paid','overdue','credited'];
const denied=()=>Object.assign(Error('You may view only your own customer commissions.'),{status:403});
const inPeriod=(date,from,to)=>date>=from&&date<=to;
const text=value=>typeof value==='string'&&Boolean(value.trim());
const sum=(a,b)=>{const n=a+b;if(!Number.isSafeInteger(n))throw Error('Commission totals exceed the supported precision.');return n;};
const money=value=>{if(value==null)throw Error('A sale amount is missing.');return journalCents(value);};
const date=value=>{journalDate(value);return value;};
const fieldSource=row=>row.field_sale_id||row.source_field_sale_id||row.origin_field_sale_id||row.fieldSaleId||row.sourceFieldSaleId||'';

export function commissionMonth(month=businessDate().slice(0,7),asOf=businessDate()){
 if(typeof month!=='string'||!/^\d{4}-\d{2}$/.test(month))throw Error('Choose a valid commission month.');
 const from=date(month+'-01');date(asOf);
 if(from>asOf)throw Error('Choose the current month or an earlier commission month.');
 const next=new Date(from+'T12:00:00Z');next.setUTCMonth(next.getUTCMonth()+1);next.setUTCDate(0);
 return {month,from,to:[next.toISOString().slice(0,10),asOf].sort()[0],as_of:asOf};
}

function commissionPeriod(body) {
 if (!Object.hasOwn(body,'from') && !Object.hasOwn(body,'to')) return commissionMonth(body.month);
 const asOf=businessDate();
 const range=accountingPeriodRange({mode:'custom',from:body.from,to:body.to},{maxDate:asOf});
 if (!range || Object.hasOwn(body,'month')) throw Error('Choose a valid date range.');
 return {...range,as_of:asOf};
}

function checkedRevenue(journal,lines,accounts){
 if(!journal||!ledgerStatuses.includes(journal.status)||!journal.id||!lines.length||lines.some(l=>l.journal_id!==journal.id||l.status&&!ledgerStatuses.includes(l.status))||new Set(lines.map(l=>l.id)).size!==lines.length)throw Error('Unverified sale journal.');
 date(journal.entry_date);
 const checked=checkedJournalLines(lines);
 if(money(journal.total_debit)!==money(checked.debit)||money(journal.total_credit)!==money(checked.credit))throw Error('Unverified sale journal totals.');
 if(journal.posting_payload&&journal.posting_payload!==journalPayload({entryDate:journal.entry_date,description:journal.description,sourceModule:journal.source_module,sourceDocumentType:journal.source_document_type,lines:checked.lines}))throw Error('Unverified sale journal payload.');
 let revenue=0;
 for(const line of checked.lines){const account=accounts.get(line.account_id);if(!account)throw Error('The sale journal references a missing account.');if(account.account_type==='revenue')revenue=sum(revenue,money(line.credit)-money(line.debit));}
 return revenue;
}

function vatReversalMatches(correction,originalLines,reversalLines,accounts){
 const relevant=id=>id===correction.marker.tax_account_id||accounts.get(id)?.account_type==='revenue';
 const effective=invoiceVatEffectiveLines(originalLines,correction).filter(line=>relevant(line.account_id));
 const expected=new Map(effective.map(line=>[line.account_id,money(line.credit)]));
 for(const line of reversalLines.filter(line=>relevant(line.account_id))){
  if(!expected.has(line.account_id)||money(line.credit)||money(line.debit)!==expected.get(line.account_id))return false;
  expected.delete(line.account_id);
 }
 return !expected.size;
}

// Sales belong to their customer acquisition owner, independently of the seller.
// Linked invoices and FieldSales represent one source, never two commissions.
export function verifiedCommissionSales({invoices=[],fieldSales=[],journals=[],journalLines=[],accounts=[],from,to}){
 const headers=new Map(journals.map(j=>[j.id,j])),accountMap=new Map(accounts.map(a=>[a.id,a])),lines=new Map(),sourceHeaders=new Map(),vatHeaders=new Map();
 for(const line of journalLines){const rows=lines.get(line.journal_id)||[];rows.push(line);lines.set(line.journal_id,rows);}
 for(const header of journals.filter(j=>ledgerStatuses.includes(j.status))){const key=header.source_document_type+':'+header.source_document_id;sourceHeaders.set(key,(sourceHeaders.get(key)||0)+1);}
 for(const header of journals.filter(j=>j.source_document_type===INVOICE_VAT_CORRECTION_TYPE)){const rows=vatHeaders.get(header.source_document_id)||[];rows.push(header);vatHeaders.set(header.source_document_id,rows);}
 const fields=fieldSales.filter(row=>row.status==='approved_posted'&&row.supply_kind!=='exchange');
 const fieldJournals=new Set(fields.map(row=>row.journal_id).filter(Boolean));
 const linked=invoices.filter(row=>fieldSource(row)||fieldJournals.has(row.journal_id));
 let unverified=linked.filter(row=>!fields.some(f=>f.id===fieldSource(row)&&f.journal_id===row.journal_id||f.journal_id===row.journal_id)).length;
 const candidates=[...fields.map(row=>({row,type:'FieldSale',kind:'Commercial supply',dateKey:'transaction_date',sellerKey:'commercial_id',nameKey:'commercial_name'})),...invoices.filter(row=>!linked.includes(row)&&invoiceStatuses.includes(row.status)&&!isOpeningRecord(row)&&!row.opening_receivable_id&&!row.is_opening_balance).map(row=>({row,type:'Invoice',kind:'Invoice',dateKey:'invoice_date',sellerKey:'salesperson_id',nameKey:'salesperson_name'}))];
 const journalUses=new Map();for(const item of candidates)journalUses.set(item.row.journal_id,(journalUses.get(item.row.journal_id)||0)+1);
 const sales=[];
 for(const {row,type,kind,dateKey,sellerKey,nameKey} of candidates){
  try{
   const originalDate=date(row[dateKey]),total=money(row.total),net=money(row.subtotal),tax=money(row.tax_total??0),header=headers.get(row.journal_id),originalLines=lines.get(row.journal_id)||[];
   if(!text(row.id)||!text(row.customer_id)||!total||sum(net,tax)!==total||journalUses.get(row.journal_id)!==1||sourceHeaders.get(type+':'+row.id)!==1||!header||header.source_document_type!==type||header.source_document_id!==row.id||header.source_module!==(type==='Invoice'?'sales':'field_sales')||header.entry_date!==originalDate||header.reversal_of||checkedRevenue(header,originalLines,accountMap)!==net)throw Error('Unverified sale source.');
   const vatJournals=type==='Invoice'?vatHeaders.get(row.id)||[]:[];
   if(vatJournals.length>1)throw Error('Unverified invoice VAT correction.');
   const [vatJournal]=vatJournals;
   const vatCorrection=type==='Invoice'?verifyInvoiceVatCorrection({invoice:row,originalJournal:header,originalLines,journal:vatJournal,lines:lines.get(vatJournal?.id)||[],accounts:accountMap}):null;
   const effectiveNet=vatCorrection?money(vatCorrection.marker.subtotal):net;
   const reversal=row.sale_reversal;
   if(reversal){
    const correction=headers.get(reversal.journal_id),reversalDate=date(reversal.date),reversalLines=lines.get(reversal.journal_id)||[];
    if(!text(reversal.journal_id)||header.reversed_by_journal!==reversal.journal_id||reversalDate<originalDate||row.sale_reversal_date!==reversalDate||money(reversal.total)!==total||sum(money(reversal.customer_credit),money(reversal.unpaid_cancelled))!==total||!correction||correction.status!=='posted'||correction.source_module!=='sales'||correction.source_document_type!=='SaleReversal'||correction.source_document_id!==header.id||correction.reversal_of!==header.id||correction.reversed_by_journal||correction.entry_date!==reversalDate||checkedRevenue(correction,reversalLines,accountMap)!==-effectiveNet||type==='Invoice'&&row.status!=='credited')throw Error('Unverified sale reversal.');
    if(reversal.vat_correction_journal_id!==vatCorrection?.journal.id||vatCorrection&&!vatReversalMatches(vatCorrection,originalLines,reversalLines,accountMap))throw Error('Unverified invoice VAT reversal.');
   }else if(header.status!=='posted'||header.reversed_by_journal||row.sale_reversal_date||type==='Invoice'&&row.status==='credited')throw Error('Missing sale reversal evidence.');
   const frozenOwner=Object.hasOwn(row,'sales_supply_acquisition_agent_id');
   if(frozenOwner&&typeof row.sales_supply_acquisition_agent_id!=='string')throw Error('Invalid customer acquisition snapshot.');
   const base={location_id:row.location_id||'',location_name:row.location_name||'',acquisition_customer_id:row.sales_supply_acquisition_customer_id||'',receipt_reference:row.receipt_reference||'',original_total:total/100,original_net:effectiveNet/100,original_date:originalDate,original_journal_id:header.id,vat_journal_id:vatCorrection?.journal.id||'',document_id:row.id,document_number:row.invoice_number||row.sale_number||row.id,source:type,source_label:kind,customer_id:row.customer_id,customer_name:row.customer_name||'',salesperson_id:row[sellerKey]||'',salesperson_name:row[nameKey]||'',...(frozenOwner?{acquisition_agent_id:row.sales_supply_acquisition_agent_id}:{}),registration_user_id:row.sales_supply_registration_user_id||''};
   if(inPeriod(originalDate,from,to))sales.push({...base,id:type+':'+row.id,date:originalDate,journal_id:header.id,journal_reference:header.journal_number||header.id,net:effectiveNet/100,total:total/100,is_reversal:false});
   if(reversal&&inPeriod(reversal.date,from,to))sales.push({...base,id:'reversal:'+type+':'+row.id,date:reversal.date,journal_id:reversal.journal_id,journal_reference:headers.get(reversal.journal_id)?.journal_number||reversal.journal_id,net:-effectiveNet/100,total:-total/100,is_reversal:true,adjustment_reference:reversal.journal_number||reversal.journal_id,adjustment_reason:reversal.reason||''});
  }catch{unverified++;}
 }
 return {sales:sales.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id)),unverified_sales:unverified};
}

function registeredDate(customer){
 const value=customer.acquisition_date||customer.registered_at;
 if(typeof value!=='string'||!value)return '';
 try{return value.length===10?date(value):businessDate(new Date(value));}catch{return '';}
}
function rateValue(value,max){
 if(value==null||value==='')return {value:null};
 if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>max)return {value:null,error:true};
 return {value};
}
function saleAttribution(sale,customers){
 const billed=customers.get(sale.customer_id),point=customers.get(sale.location_id);
 if(!billed)return {customer:null,sale};
 if(!point||point.parent_id!==billed.id)return {customer:billed,sale};
 const branchSale={...sale,billing_customer_id:billed.id,billing_customer_name:billed.business_name||'',customer_id:point.id,customer_name:point.business_name||''};
 // Older parent-billed orders froze the parent owner, even for a branch
 // registered independently. Only a branch snapshot establishes its owner.
 if(sale.acquisition_customer_id!==point.id)delete branchSale.acquisition_agent_id;
 return {customer:point,sale:branchSale};
}

export function customerCommissionModel({employees=[],customers=[],sales=[],month,from,to,as_of}){
 const employeeMap=new Map(employees.map(e=>[e.id,e])),sourceCustomers=new Map(customers.map(c=>[c.id,c])),customerMap=new Map(),summary=new Map();
 const customerView=(customer,agentId,historical=false)=>{const agent=employeeMap.get(agentId),registered=registeredDate(customer),registeredInPeriod=!historical&&Boolean(registered&&inPeriod(registered,from,to));return {id:customer.id,report_key:customer.id+':'+agentId,business_name:customer.business_name||'',parent_id:customer.parent_id||'',parent_name:customer.parent_name||sourceCustomers.get(customer.parent_id)?.business_name||'',agent_id:agentId,agent_name:agent.full_name||customer.acquired_by_name||'',registered_date:registered,registered_in_period:registeredInPeriod,...(month?{registered_this_month:registeredInPeriod}:{}),verified:customer.acquisition_verified==='verified_unique',eligible_for_commission:!['duplicate','rejected'].includes(customer.acquisition_verified),historical_only:historical,net_sales:0,total_sales:0,sales_count:0};};
 for(const customer of customers){const agentId=owner(customer);if(!agentId||!employeeMap.has(agentId))continue;
  const view=customerView(customer,agentId);customerMap.set(view.report_key,view);
 }
 for(const employee of employees){const plan=fieldCompensation(employee),rate=rateValue(plan?.basis==='acquired_revenue'?plan.commission_rate_percent:employee.commission_rate_percent,100),bonus=rateValue(employee.new_customer_bonus,1e9),invalid=rate.error||bonus.error;let bonusCents=0;
  try{if(bonus.value!==null)bonusCents=journalCents(bonus.value);}catch{bonus.error=true;}
  summary.set(employee.id,{id:employee.id,full_name:employee.full_name||'',registered_customers:0,total_customers:0,verified_new_customers:0,net_sales:0,total_sales:0,eligible_net_sales:0,sales_count:0,commission_rate_percent:rate.value,new_customer_bonus:bonus.value,configured:!invalid&&!bonus.error&&(rate.value!==null||bonus.value!==null),configuration_error:invalid||bonus.error?'Review the employee commission rate and customer bonus before calculating commissions.':'',_bonus_cents:bonusCents});
 }
 for(const customer of customerMap.values()){const row=summary.get(customer.agent_id);row.total_customers++;if(customer.registered_in_period)row.registered_customers++;if(customer.registered_in_period&&customer.verified&&customer.eligible_for_commission)row.verified_new_customers++;}
 const attributed=[];
 for(const candidate of sales){const {customer:sourceCustomer,sale}=saleAttribution(candidate,sourceCustomers);if(!sourceCustomer)continue;const agentId=commissionSaleOwner(sale,sourceCustomer);if(!agentId||!employeeMap.has(agentId))continue;const key=sourceCustomer.id+':'+agentId;let customer=customerMap.get(key);if(!customer){customer=customerView(sourceCustomer,agentId,true);customerMap.set(key,customer);}const row=summary.get(agentId),net=Math.round(sale.net*100),total=Math.round(sale.total*100);if(!Number.isSafeInteger(net)||!Number.isSafeInteger(total))throw Error('Commission totals exceed the supported precision.');
  for(const target of [row,customer]){target.net_sales=sum(Math.round(target.net_sales*100),net)/100;target.total_sales=sum(Math.round(target.total_sales*100),total)/100;if(!sale.is_reversal)target.sales_count++;}
  if(customer.eligible_for_commission)row.eligible_net_sales=sum(Math.round(row.eligible_net_sales*100),net)/100;
  attributed.push({...sale,eligible_for_commission:customer.eligible_for_commission,agent_id:customer.agent_id,agent_name:customer.agent_name});
 }
 for(const row of summary.values()){
  row.commission_estimate=row.configured&&row.commission_rate_percent!==null?percentageCents(Math.round(row.eligible_net_sales*100),row.commission_rate_percent)/100:null;
  row.customer_bonus_estimate=row.configured&&row.new_customer_bonus!==null?sum(0,row._bonus_cents*row.verified_new_customers)/100:null;
  row.estimated_total=row.configured?sum(Math.round((row.commission_estimate||0)*100),Math.round((row.customer_bonus_estimate||0)*100))/100:null;delete row._bonus_cents;
 }
 return {month,from,to,as_of,basis:'net_sales',is_estimate:true,agents:[...summary.values()].sort((a,b)=>a.full_name.localeCompare(b.full_name)),customers:[...customerMap.values()].sort((a,b)=>a.business_name.localeCompare(b.business_name)),sales:attributed,unassigned_customers:customers.filter(c=>!owner(c)||!employeeMap.has(owner(c))).length};
}

async function byIds(store,key,ids,filters={}){const rows=[],unique=[...new Set(ids.filter(Boolean))];for(let i=0;i<unique.length;i+=100)rows.push(...await readRecords(store,{...filters,[key]:{$in:unique.slice(i,i+100)}}));return rows;}

async function reportModuleAccess(client,role,canViewAll,ownReport){
 const globalModule=canViewAll&&role==='warehouse_manager'?'sales_reports':'commercial',checked=new Map();
 const permitted=async module=>{if(checked.has(module))return checked.get(module);try{await client.auth.assertModule?.(module);checked.set(module,true);return true;}catch(error){if(error.status!==403)throw error;checked.set(module,false);return false;}};
 if(!ownReport||role==='admin'||role==='commercial'){if(!await permitted(globalModule))throw denied();return canViewAll;}
 // An operational employee may inspect only their own customer portfolio.
 // This grants neither sales entry nor access to another employee's report.
 let ownAllowed=false;for(const module of ['commercial','sales','inventory','purchases','cashier'])if(await permitted(module)){ownAllowed=true;break;}
 if(!ownAllowed)throw denied();
 return canViewAll&&await permitted(globalModule);
}

export async function employeeCommissionReport(s,employees,period,selected=''){
 const customers=selected?await readRecords(s.Customer,{$or:[{acquired_by_id:selected},{registered_employee_id:selected},{customer_acquisition_employee_ids:{$in:[selected]}}]}):await readRecords(s.Customer);
 const owned=customers.filter(customer=>!selected||owner(customer)===selected||customer.customer_acquisition_employee_ids?.includes(selected));
 const ids=owned.map(customer=>customer.id),branchIds=owned.filter(customer=>customer.parent_id).map(customer=>customer.id);
 const dateFilter=key=>({$or:[{[key]:{$gte:period.from,$lte:period.to}},{sale_reversal_date:{$gte:period.from,$lte:period.to}}]});
 async function candidates(store,filter){
   const groups=await Promise.all([byIds(store,'customer_id',ids,filter),byIds(store,'location_id',branchIds,filter),
     selected?readRecords(store,{...filter,sales_supply_acquisition_agent_id:selected}):[]]);
   return [...new Map(groups.flat().map(row=>[row.id,row])).values()];
 }
 const [allInvoices,allFields]=await Promise.all([candidates(s.Invoice,{status:{$in:invoiceStatuses},...dateFilter('invoice_date')}),
   candidates(s.FieldSale,{status:'approved_posted',...dateFilter('transaction_date')})]);
 const customerMap=new Map(owned.map(row=>[row.id,row]));
 const extraIds=[...allInvoices,...allFields].flatMap(row=>[row.customer_id,row.location_id]).filter(id=>id&&!customerMap.has(id));
 for(const customer of await byIds(s.Customer,'id',extraIds))customerMap.set(customer.id,customer);
 const reportCustomers=[...customerMap.values()];
 const belongs=row=>{
   if(!selected)return true;
   const {customer,sale}=saleAttribution({customer_id:row.customer_id,location_id:row.location_id,acquisition_customer_id:row.sales_supply_acquisition_customer_id,
     date:row.invoice_date||row.transaction_date,...(Object.hasOwn(row,'sales_supply_acquisition_agent_id')?{acquisition_agent_id:row.sales_supply_acquisition_agent_id}:{})},customerMap);
   return customer&&commissionSaleOwner(sale,customer)===selected;
 };
 const invoices=allInvoices.filter(belongs),fields=allFields.filter(belongs);
 const journalIds=[...invoices,...fields].flatMap(row=>[row.journal_id,row.sale_reversal?.journal_id]),invoiceIds=invoices.filter(i=>!fieldSource(i)).map(i=>i.id);
 const [byReference,invoiceHeaders,fieldHeaders,vatHeaders,accounts]=await Promise.all([byIds(s.JournalEntry,'id',journalIds),byIds(s.JournalEntry,'source_document_id',invoiceIds,{source_document_type:'Invoice'}),byIds(s.JournalEntry,'source_document_id',fields.map(f=>f.id),{source_document_type:'FieldSale'}),byIds(s.JournalEntry,'source_document_id',invoiceIds,{source_document_type:INVOICE_VAT_CORRECTION_TYPE}),readRecords(s.Account)]);
 const journals=[...new Map([...byReference,...invoiceHeaders,...fieldHeaders,...vatHeaders].map(row=>[row.id,row])).values()],journalLines=await byIds(s.JournalLine,'journal_id',journals.map(j=>j.id)),verified=verifiedCommissionSales({invoices,fieldSales:fields,journals,journalLines,accounts,...period});
 const result=customerCommissionModel({employees,customers:reportCustomers,sales:verified.sales,...period});
 return {result,reportCustomers,unverified_sales:verified.unverified_sales};
}

export async function customerCommissionAction(client,user,body={}){
 const {employee}=await requireStaff(client,user,ROLE_KEYS,'customer commission reports'),role=principalRole(user,employee),canViewAll=canViewAllCommercialReports(role,employee);
 if(!user?.id||role!=='admin'&&(!employee||employee.status!=='active'||employee.user_id&&employee.user_id!==user.id))throw denied();
 if(body.action!=='customerCommissions'||Object.keys(body).some(key=>!['action','month','commercialId','from','to','sourceEntryId'].includes(key)))throw Error('Choose a valid customer commission report.');
 const requested=body.commercialId??'';if(typeof requested!=='string'||requested.length>200)throw denied();
 if(!canViewAll&&requested&&requested!==employee.id)throw denied();
 const canViewAllReport=await reportModuleAccess(client,role,canViewAll,!canViewAll||Boolean(employee?.id&&requested===employee.id));
 const period=commissionPeriod(body),selected=canViewAll?requested:employee.id,s=client.asServiceRole.entities;
 const [staff,catalogue]=await Promise.all([selected?byIds(s.Employee,'id',[selected]):readRecords(s.Employee),client.auth.roleCatalogue?.()]);
 const employees=staff.map(person=>({...person,access_template:catalogue?.roles?.[person.role]?.template_role}));
 if(selected&&!employees.length)throw Error('Choose an existing employee for the commission report.');
 const {result,reportCustomers,unverified_sales}=await employeeCommissionReport(s,employees,period,selected);
 if(Object.hasOwn(body,'sourceEntryId')){
   if(typeof body.sourceEntryId!=='string'||body.sourceEntryId.length>300)throw denied();
   const entry=result.sales.find(row=>row.id===body.sourceEntryId);
   if(!entry)throw denied();
   const invoice=entry.source==='Invoice';
   const lines=await readRecords(invoice?s.InvoiceLine:s.FieldSaleLine,{[invoice?'invoice_id':'field_sale_id']:entry.document_id});
   return {document:{...entry,lines:lines.map(line=>({id:line.id,product_name:line.product_name||line.product_id,quantity:line.quantity,unit:line.unit,
     unit_price:line.unit_price,total:invoice?line.total:Math.round((Number(line.line_total)+Number(line.tax_amount||0))*100)/100}))}};
 }
 const canAssign=role==='admin',[assignmentCustomers,assignmentEmployees]=await Promise.all([canAssign&&selected?readRecords(s.Customer):reportCustomers,canAssign&&selected?readRecords(s.Employee):employees]);
 const activeCustomers=canAssign?assignmentCustomers.filter(customer=>customer.is_active!==false&&!customer.customer_removed_at):[];
 const reviewedCustomers=activeCustomers.filter(c=>owner(c)||c.customer_acquisition_reviews?.length).map(c=>({id:c.id,business_name:c.business_name,owner_id:owner(c),owner_name:c.acquired_by_name||'',review_id:c.customer_acquisition_assignment_id||'',reviews:(c.customer_acquisition_reviews||[]).map(({previous_employee_id,previous_employee_name,employee_id,employee_name,effective_date,reason,reviewed_by_name,reviewed_at,finalized_periods})=>({previous_employee_id,previous_employee_name,employee_id,employee_name,effective_date,reason,reviewed_by_name,reviewed_at,finalized_periods}))}));
 const unassigned=activeCustomers.filter(c=>!owner(c));
 const locations=await byIds(s.CustomerLocation,'customer_id',result.customers.filter(c=>!c.historical_only).map(c=>c.id),{is_active:{$ne:false}});
 const branches=new Map();
 for(const point of locations){const group=branches.get(point.customer_id)||[];group.push({id:point.id,name:point.name});branches.set(point.customer_id,group);}
 const ownedBranches=new Map();
 for(const child of result.customers.filter(c=>c.parent_id&&!c.historical_only)){
   const key=child.parent_id+':'+child.agent_id,group=ownedBranches.get(key)||[];
   group.push({id:child.id,name:child.business_name});ownedBranches.set(key,group);
 }
 for(const customer of result.customers){
   const points=[...(branches.get(customer.id)||[]),...(ownedBranches.get(customer.report_key)||[])];
   customer.branches=customer.historical_only?[]:[...new Map(points.map(point=>[point.id,point])).values()];
 }

 return {...result,acquisition_review_customers:reviewedCustomers,scope:canViewAllReport?'all':'own',can_view_all:canViewAllReport,can_assign_customers:canAssign,selected_agent_id:selected,unassigned_customers:canAssign?unassigned.length:canViewAllReport?result.unassigned_customers:0,unassigned_customer_details:unassigned.filter(c=>!c.customer_acquisition_reviews?.length).map(c=>({id:c.id,business_name:c.business_name||'',registered_date:registeredDate(c),registered_by_id:c.registered_by_id||''})),assignment_agents:canAssign?assignmentEmployees.filter(e=>e.status==='active'&&!e.employee_removed_at).map(e=>({id:e.id,full_name:e.full_name||''})).sort((a,b)=>a.full_name.localeCompare(b.full_name)):[],unverified_sales};
}
