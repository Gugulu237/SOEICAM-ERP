import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {build} from 'esbuild';
import {businessDate} from '../src/lib/business-date.js';
import {catalogueFromStored,decorateEmployee} from '../src/server/domain/role-catalogue.js';
import {assetTestDatabase} from './helpers/asset-test-database.mjs';

async function routes(){
  const mocks={
    'auth.js':'export const authenticateRequest=async()=>globalThis.__fieldEmployeeContext;export const checkOrigin=()=>{};export const apiError=e=>Response.json({error:e.message},{status:e.status||400});',
    'db.js':'export const database=()=>globalThis.__assetDB;export const transaction=fn=>globalThis.__assetTransaction(fn);',
    'files.js':'export const validateReceiptPhotos=async()=>{},validateExpenseReceipt=async()=>{};',
  };
  const output=await build({
    stdin:{contents:"export {POST as field} from './src/app/api/functions/[name]/route.js';export {GET as customerActivity} from './src/app/api/customers/[id]/activity/route.js';export {GET as viewPayroll,POST as payroll} from './src/app/api/accounting/payroll/route.js';export {serviceEntities} from './src/server/entities.js';",resolveDir:process.cwd()},
    bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'isolated-employee-routes',setup(b){
      b.onResolve({filter:/server-only|(?:auth|db|files)\.js$|^@\/server\/(?:auth|db)$/},args=>{
        if(args.path==='server-only')return {path:'empty',namespace:'employee-fixture'};
        const filename=args.path.startsWith('@/')?path.resolve('src',args.path.slice(2)+'.js'):path.resolve(path.dirname(args.importer),args.path);
        const name=path.basename(filename);
        if(filename===path.resolve('src/server',name)&&mocks[name])return {path:name,namespace:'employee-fixture'};
      });
      b.onLoad({filter:/.*/,namespace:'employee-fixture'},args=>({contents:mocks[args.path]||''}));
    }}],
  });
  const app=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
  return {
    stores:app.serviceEntities,
    async customerActivity(actor,id,query) {
      globalThis.__fieldEmployeeContext=actor;
      const request=new Request('http://localhost/api/customers/'+id+'/activity?'+new URLSearchParams(query));
      const response=await app.customerActivity(request,{params:Promise.resolve({id})});
      return {status:response.status,data:await response.json()};
    },
    field:routeCaller('functions/fieldOps',request=>app.field(request,{params:Promise.resolve({name:'fieldOps'})})),
    payroll:routeCaller('accounting/payroll',app.payroll),
    async payrollView(actor,run){globalThis.__fieldEmployeeContext=actor;const response=await app.viewPayroll(new Request('http://localhost/api/accounting/payroll?run='+run));assert.equal(response.status,200);return response.json();},
  };
}

function routeCaller(pathname,handler){
  return async (actor,body)=>{
    globalThis.__fieldEmployeeContext=actor;
    const request=new Request('http://localhost/api/'+pathname,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    });
    const response=await handler(request),data=await response.json();
    assert.equal(response.status,200,body.action+' '+JSON.stringify(data).slice(0,1200));
    return data;
  };
}

async function staff(stores,id,role,roleCatalogue){
  const user={id:'login-'+id,email:id+'@example.test',role:'user',full_name:id};
  const employee=await stores.Employee.create({id,full_name:id,user_id:user.id,role,job_title:role,status:'active'});
  return {role,user,employee:decorateEmployee(user,employee,roleCatalogue),roleCatalogue};
}

async function deliver(stores,locationId,date,quantity){
  const order=await stores.SalesOrder.create({id:'order-'+locationId,order_number:'SO-'+locationId,customer_id:'chain',location_id:locationId,order_date:date,delivery_date:date,status:'delivered'});
  await stores.SalesOrderLine.create({order_id:order.id,product_id:'cup',quantity:100,delivered_quantity:quantity,unit_price:500,unit:'ea'});
}

async function postInvoice(stores,id,customerId,seller,date,net=10000){
  const tax=Math.round(net*0.1925),total=net+tax,journalId='journal-'+id;
  await stores.Invoice.create({id,invoice_number:'INV-'+id,customer_id:customerId,salesperson_id:seller,invoice_date:date,status:'posted',journal_id:journalId,subtotal:net,tax_total:tax,total});
  await stores.JournalEntry.create({id:journalId,journal_number:'JE-'+id,entry_date:date,description:'Posted customer invoice',status:'posted',source_module:'sales',source_document_type:'Invoice',source_document_id:id,total_debit:total,total_credit:total});
  for(const [account_id,debit,credit] of [['ar',total,0],['revenue',0,net],['tax',0,tax]]){
    await stores.JournalLine.create({journal_id:journalId,account_id,debit,credit,status:'posted'});
  }
}

test('assigned branch supplies, individually confirmed outlet earnings and acquired-customer commissions reach monthly payroll',async t=>{
  const fixture=await assetTestDatabase();
  t.after(async()=>{delete globalThis.__fieldEmployeeContext;await fixture.close();});
  for(const migration of ['202610180001_outlet_daily_reports.sql','202610180002_outlet_delivery_shelf_checks.sql']){
    await fixture.db.exec(await readFile('supabase/migrations/'+migration,'utf8'));
  }
  const {stores:s,field,payroll,customerActivity}=await routes();
  const roleCatalogue=catalogueFromStored(null),date=businessDate();
  const manager={user:{id:'gm',role:'admin',email:'gm@example.test'},employee:null,role:'admin',roleCatalogue};
  const openReport=await staff(s,'morning','hotesse',roleCatalogue),closeReport=await staff(s,'evening','hotesse',roleCatalogue);
  const prospector=await staff(s,'prospector','commercial',roleCatalogue);
  const seller=await staff(s,'seller','commercial',roleCatalogue);
  await s.Customer.create({id:'chain',business_name:'Retail group',is_active:true});
  await s.Customer.create({id:'branch',business_name:'East branch',parent_id:'chain',is_active:true,acquired_by_id:'prospector',acquisition_date:date,acquisition_verified:'verified_unique'});
  await s.Customer.create({id:'sibling',business_name:'West branch',parent_id:'chain',is_active:true,salesperson_id:'seller'});
  await s.Product.create({id:'cup',sku:'CUP',name:'Yoghurt cup',inventory_type:'assembly',unit_of_measure:'ea',selling_price:500,is_active:true});
  for(const [id,account_number,account_type,normal_balance] of [['ar','1210','asset','debit'],['revenue','4110','revenue','credit'],['tax','2210','liability','credit']]){
    await s.Account.create({id,name:id,account_number,account_type,normal_balance,is_posting:true,is_active:true});
  }
  await postInvoice(s,'branch-sale','branch','seller',date);
  await postInvoice(s,'other-sale','sibling','seller',date);
  await deliver(s,'branch',date,20);
  await deliver(s,'sibling',date,90);

  const employees=['morning','evening'];
  const assignment=await field(manager,{action:'assignCustomerHotesse',customerId:'branch',employeeIds:employees,expectedEmployeeIds:[],requestKey:randomUUID()});
  const locationId=assignment.location.id;
  const dashboard=actor=>field(actor,{action:'employeeDashboard'});
  for(const [actor,eligible,commission] of [[prospector,10000,500],[seller,0,0]]){
    const {earnings}=await dashboard(actor);
    assert.deepEqual([earnings?.base_salary,earnings?.eligible_sales,earnings?.commission],[75000,eligible,commission],actor.employee.id+' dashboard earnings');
    const portfolio=await field(actor,{action:'customerCommissions',from:date.slice(0,8)+'01',to:date});
    assert.deepEqual(portfolio.agents.map(a=>[a.id,a.eligible_net_sales,a.commission_estimate]),[[actor.employee.id,eligible,commission]]);
  }
  const morning=await dashboard(openReport);
  assert.deepEqual(morning.locations.map(row=>row.id),[locationId]);
  assert.equal(morning.outletProducts[locationId][0].cumulative_supplied,20);
  assert.deepEqual(morning.outletDeliveries[locationId].map(row=>row.document_number),['SO-branch']);
  await field(openReport,{action:'recordOutletRetailSale',locationId,productId:'cup',quantity:2,snapshotKey:morning.locations[0].stock_snapshot_key,requestKey:randomUUID()});
  const prepare=()=>field(closeReport,{action:'prepareOutletVisit',locationId,visitDate:date});
  const lines=sold=>[{product_id:'cup',sold_quantity:sold,damaged_quantity:0,quantity:20-sold}];
  const initial=await prepare();
  const draft=(await field(closeReport,{action:'saveOutletVisitDraft',locationId,visitDate:date,snapshotKey:initial.snapshotKey,requestKey:randomUUID(),lines:lines(4)})).report;
  assert.equal(draft.status,'draft');assert.equal((await prepare()).report.id,draft.id);
  const change=async(previous,sold,correctionReason='')=>field(closeReport,{action:'submitOutletVisit',locationId,visitDate:date,snapshotKey:(await prepare()).snapshotKey,requestKey:randomUUID(),reportId:previous.id,revision:previous.revision,lines:lines(sold),correctionReason});
  const first=(await change(draft,4)).report;
  const returned=(await field(manager,{action:'returnOutletVisit',reportId:first.id,revision:first.revision,requestKey:randomUUID(),notes:'Recheck units'})).report;
  assert.equal(returned.return_reason,'Recheck units');
  const {report}=await change(returned,5);
  const run=await payroll(manager,{action:'create',year:Number(date.slice(0,4)),month:Number(date.slice(5,7)),requestKey:randomUUID()});
  const gross=async()=>Object.fromEntries((await s.PayrollLine.filter({payroll_id:run.id})).map(line=>[line.employee_id,line.gross_pay]));
  assert.deepEqual(await gross(),{morning:30000,evening:30000,prospector:75500,seller:75000});

  const review={action:'reviewOutletVisit',reportId:report.id,revision:report.revision};
  await field(manager,review);
  assert.equal((await field(manager,review)).reused,true);
  const profilePeriod={from:date,to:date};
  const group=await customerActivity(manager,'chain',profilePeriod);
  assert.equal(group.status,200,JSON.stringify(group.data));
  assert.deepEqual([group.data.totals.confirmed_retail,group.data.totals.sales,group.data.delivered_products[0].quantity],[2500,23850,110]);
  const customerGrant={...openReport,employee:{...openReport.employee,allowed_modules:[...openReport.employee.allowed_modules,'customers']}};
  const assignedBranch=await customerActivity(customerGrant,'chain',{...profilePeriod,location:locationId});
  assert.equal(assignedBranch.status,200,JSON.stringify(assignedBranch.data));
  assert.deepEqual(assignedBranch.data.totals,{confirmed_retail:2500,deliveries:1});
  assert.deepEqual(assignedBranch.data.branches.map(b=>b.id),['branch']);
  assert.equal(assignedBranch.data.delivered_products[0].quantity,20);
  assert.doesNotMatch(JSON.stringify(assignedBranch.data),/West branch|sibling|base_salary|commission_allocations/);
  assert.equal((await customerActivity(customerGrant,'sibling',profilePeriod)).status,404);
  const stored=await s.OutletVisit.get(report.id);
  assert.deepEqual(Object.fromEntries(stored.commission_allocations.map(part=>[part.employee_id,part.sales_total])),{morning:1000,evening:1500});
  assert.deepEqual((await s.OutletVisit.filter({commission_employee_ids:{$in:['morning']}})).map(row=>row.id),[report.id],'stored IDs must support PostgreSQL membership filters');
  const morningEarnings=(await dashboard(openReport)).earnings,eveningEarnings=(await dashboard(closeReport)).earnings;
  assert.deepEqual([morningEarnings.eligible_sales,morningEarnings.commission],[1000,50]);
  assert.deepEqual([eveningEarnings.eligible_sales,eveningEarnings.commission],[1500,75]);
  await field(manager,{action:'assignCustomerHotesse',customerId:'branch',employeeIds:['evening'],expectedEmployeeIds:employees,requestKey:randomUUID()});
  const reassigned=await dashboard(openReport);
  assert.deepEqual(reassigned.locations,[]);
  assert.equal(reassigned.earnings.commission,50);
  const sync=revision=>payroll(manager,{action:'syncEmployees',runId:run.id,revision});
  const refreshed=await sync(run.payroll_revision);
  assert.deepEqual(await gross(),{morning:30050,evening:30075,prospector:75500,seller:75000});
  assert.equal((await sync(refreshed.run.payroll_revision)).reused,true);
  const correction=(await change(stored,6,'One more unit on the sales sheet')).report;
  assert.equal((await dashboard(closeReport)).earnings.commission,75,'latest confirmation remains payable while correction awaits review');
  assert.equal(correction.last_confirmed.sales_total,2500);
  const accepted=(await field(manager,{...review,revision:correction.revision,requestKey:randomUUID()})).report;
  assert.equal(accepted.sales_total,3000);assert.equal(accepted.revision_history.at(-2).before.sales_total,2500);
  await sync(refreshed.run.payroll_revision);
  assert.deepEqual(await gross(),{morning:30050,evening:30100,prospector:75500,seller:75000});
});

test('payroll locks source amounts, revision numbers and signed credit journals while the open run follows only confirmed eligible sales',async t=>{
  const fixture=await assetTestDatabase();t.after(async()=>{delete globalThis.__fieldEmployeeContext;await fixture.close();});
  const {stores:s,field,payroll,payrollView}=await routes(),roleCatalogue=catalogueFromStored(null),date=businessDate(),month=date.slice(0,7),now=date+'T10:00:00Z';
  const manager={user:{id:'gm',role:'admin',email:'gm@example.test'},employee:null,role:'admin',roleCatalogue};
  const host=await staff(s,'host','hotesse',roleCatalogue),agent=await staff(s,'agent','commercial',roleCatalogue),other=await staff(s,'other','commercial',roleCatalogue);
  for(const [id,account_number,account_type,normal_balance] of [['ar','1210','asset','debit'],['revenue','4110','revenue','credit'],['tax','2210','liability','credit'],['wages','6100','expense','debit']])
    await s.Account.create({id,name:id,account_number,account_type,normal_balance,is_posting:true,is_active:true});
  await s.CompanySettings.create({company_name:'Test company',next_journal_number:10});
  await s.AccountingPeriod.create({name:'Test year',fiscal_year:Number(date.slice(0,4)),period_number:1,start_date:month+'-01',end_date:date,status:'open'});
  for(const [id,owner] of [['acquired','agent'],['someone-else','other']])await s.Customer.create({id,business_name:id,is_active:true,acquired_by_id:owner,acquisition_verified:'verified_unique',acquisition_date:date});
  await postInvoice(s,'paid-client','acquired','other',date,400000);
  await postInvoice(s,'other-client','someone-else','agent',date,100000);

  const report=(id,amount,status)=>({id,request_key:randomUUID(),report_type:'daily_sales',employee_id:'host',location_id:id,location_name:id,
    visit_date:date,recorded_at:now,status,revision:1,reviewed_by:status==='reviewed'?'manager':'',reviewed_at:status==='reviewed'?now:null,
    lines:[{product_id:'cup',sold_quantity:amount/500,observed_price:500,sales_value:amount}],sales_total:amount});
  const confirmed=await s.OutletVisit.create(report('confirmed',200000,'reviewed'));
  await s.OutletVisit.create(report('pending',40000,'submitted'));
  const dashboard=async actor=>(await field(actor,{action:'employeeDashboard'})).earnings;
  const h=await dashboard(host),a=await dashboard(agent),o=await dashboard(other);
  assert.deepEqual([h.eligible_sales,h.pending_sales,h.commission,h.estimated_total],[200000,40000,10000,40000]);
  assert.deepEqual([a.eligible_sales,a.commission,a.estimated_total],[400000,20000,95000]);
  assert.equal(o.eligible_sales,100000);assert.equal(h.sources,undefined);assert.equal(a.sources,undefined);

  const run=await payroll(manager,{action:'create',year:Number(date.slice(0,4)),month:Number(date.slice(5,7)),requestKey:randomUUID()});
  const revision=async()=>(await s.PayrollRun.get(run.id)).payroll_revision;
  const sync=async()=>payroll(manager,{action:'syncEmployees',runId:run.id,revision:await revision()});
  const payslip=async id=>(await s.PayrollLine.filter({payroll_id:run.id,employee_id:id}))[0];
  const hostSource=(await payslip('host')).sales_earnings.sources[0],agentSources=(await payslip('agent')).sales_earnings.sources;
  assert.deepEqual([hostSource.document_id,hostSource.date,hostSource.revision,hostSource.eligible_amount],['confirmed',date,1,200000]);
  assert.deepEqual(agentSources.map(x=>[x.document_id,x.journal_id,x.eligible_amount]),[['paid-client','journal-paid-client',400000]]);
  // A submitted amendment replaces the original source only after confirmation.
  const amendment=report('confirmed',180000,'submitted');
  await s.OutletVisit.update('confirmed',{status:'submitted',revision:2,reviewed_by:'',reviewed_at:null,lines:amendment.lines,sales_total:180000,last_confirmed:confirmed,last_confirmed_employee_ids:['host']});
  const pending=await dashboard(host);assert.deepEqual([pending.eligible_sales,pending.pending_sales,pending.commission],[200000,220000,10000]);
  assert.equal((await sync()).reused,true);
  await s.OutletVisit.update('confirmed',{status:'reviewed',revision:3,reviewed_by:'manager-2',reviewed_at:now});
  await sync();assert.equal((await sync()).reused,true);
  const amended=await payslip('host');assert.deepEqual([amended.gross_pay,amended.sales_earnings.sources.length,amended.sales_earnings.sources[0].revision],[39000,1,3]);

  // Credit the acquired customer's invoice through its verified reversal journal.
  const reversal='credit-paid-client',original='journal-paid-client',total=477000;
  await s.JournalEntry.update(original,{status:'reversed',reversed_by_journal:reversal});
  await s.JournalEntry.create({id:reversal,journal_number:'CR-01',entry_date:date,description:'Credit acquired customer',status:'posted',source_module:'sales',
    source_document_type:'SaleReversal',source_document_id:original,reversal_of:original,total_debit:total,total_credit:total});
  for(const [account_id,debit,credit] of [['ar',0,total],['revenue',400000,0],['tax',77000,0]])await s.JournalLine.create({journal_id:reversal,account_id,debit,credit,status:'posted'});
  await s.Invoice.update('paid-client',{status:'credited',sale_reversal_date:date,sale_reversal:{journal_id:reversal,date,total,customer_credit:0,unpaid_cancelled:total}});
  await sync();
  const credit=await payslip('agent');
  assert.deepEqual([credit.gross_pay,credit.sales_earnings.eligible_sales,credit.sales_earnings.commission],[75000,0,0]);
  assert.deepEqual(credit.sales_earnings.sources.map(x=>[x.type,x.eligible_amount,x.journal_reference,x.original_journal_id]),
    [['invoice',400000,'JE-paid-client',original],['sale_credit',-400000,'CR-01',original]]);
  for(const line of await s.PayrollLine.filter({payroll_id:run.id})){
    await payroll(manager,{action:'reviewLine',runId:run.id,lineId:line.id,revision:await revision(),changes:{
      base_salary:line.base_salary,variable_pay:line.variable_pay,allowances:0,unpaid_time_amount:0,statutory_deductions:0,other_deductions:0,
      statutory_reviewed:true,adjustment_reason:'Monthly evidence reconciled',adjustment_reference:'Payroll source review',
    }});
  }
  const locked=await payroll(manager,{action:'approve',runId:run.id,revision:await revision(),accrualDate:date});
  assert.equal(locked.status,'posted');
  const later=report('confirmed',225000,'reviewed');
  await s.OutletVisit.update('confirmed',{lines:later.lines,sales_total:later.sales_total,revision:4});
  const view=await payrollView(manager,run.id),posted=view.lines.find(row=>row.employee_id==='host');
  assert.deepEqual([posted.gross_pay,posted.sales_earnings.sources[0].revision,posted.sales_earnings.eligible_sales],[39000,3,180000]);
  const historical=await dashboard(host);
  assert.deepEqual([historical.finalized,historical.estimated_total,historical.commission,historical.sources[0].revision],[true,39000,9000,3]);
  assert.equal(historical.sources[0].document_amount,undefined);
  assert.equal((await s.PayrollRun.get(run.id)).journal_id,locked.journal_id);
  const cashier=await staff(s,'cashier','cashier',roleCatalogue);
  const settlement=await payrollView(cashier,run.id);assert.ok(settlement.lines.every(line=>line.sales_earnings.sources===undefined));
});

test('commercial branch billing and an acquisition correction preserve the earlier owner through the actual dashboard and SQL queries',async t=>{
  const fixture=await assetTestDatabase();
  t.after(async()=>{delete globalThis.__fieldEmployeeContext;await fixture.close();});
  const {stores:s,field}=await routes(),roleCatalogue=catalogueFromStored(null),today=businessDate();
  const yesterday=new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString().slice(0,10);
  const manager={user:{id:'gm',role:'admin',email:'gm@example.test'},employee:null,role:'admin',roleCatalogue};
  const original=await staff(s,'original','commercial',roleCatalogue),corrected=await staff(s,'corrected','commercial',roleCatalogue);
  for(const [id,account_number,account_type,normal_balance] of [['ar','1210','asset','debit'],['revenue','4110','revenue','credit'],['tax','2210','liability','credit']]){
    await s.Account.create({id,name:id,account_number,account_type,normal_balance,is_posting:true,is_active:true});
  }
  await s.Customer.create({id:'chain-bill',business_name:'Chain billing customer'});
  await s.Customer.create({id:'branch-point',business_name:'Branch with an acquisition record',parent_id:'chain-bill',acquired_by_id:'original',acquired_by_name:'Original'});
  await s.Customer.create({id:'company',business_name:'Company account',salesperson_id:'original',registered_employee_id:'original',acquisition_source:'management_entry'});
  await postInvoice(s,'prior','chain-bill','corrected',yesterday,10000);await s.Invoice.update('prior',{location_id:'branch-point'});
  await postInvoice(s,'acquired','chain-bill','corrected',today,400000);await s.Invoice.update('acquired',{location_id:'branch-point'});
  await postInvoice(s,'company-sale','company','original',today,100000);
  const day=async(actor,from,to)=>field(actor,{action:'customerCommissions',from,to});
  const first=await day(original,today,today);assert.equal(first.agents[0].eligible_net_sales,400000);assert.equal(first.agents[0].commission_estimate,20000);
  const correction=await field(manager,{action:'reviewCustomerAcquisition',customerId:'branch-point',employeeId:'corrected',expectedOwnerId:'original',
    expectedReviewId:'',effectiveDate:today,reason:'Reviewed signed branch prospecting form',requestKey:randomUUID()});
  assert.equal(correction.review.previous_employee_id,'original');
  assert.deepEqual((await day(original,yesterday,today)).sales.map(row=>[row.document_id,row.net]),[['prior',10000]]);
  assert.deepEqual((await day(corrected,yesterday,today)).sales.map(row=>[row.document_id,row.net]),[['acquired',400000]]);
  const dashboard=await field(corrected,{action:'employeeDashboard',employeeId:'corrected',earningsMonth:today.slice(0,7),earningsOnly:true});
  assert.equal(dashboard.earnings.estimated_total,95000);
  assert.equal((await s.AuditLog.get(correction.review.id)).user_id,'gm');
});

test('48 delivered cups and 30 reported sold go from draft to confirmation with unchanged invoices, ledgers and warehouse stock',async t=>{
  const fixture=await assetTestDatabase();
  t.after(async()=>{delete globalThis.__fieldEmployeeContext;await fixture.close();});
  await fixture.db.exec(await readFile('supabase/migrations/202610180001_outlet_daily_reports.sql','utf8'));
  const {stores:s,field}=await routes(),date=businessDate(),roleCatalogue=catalogueFromStored(null);
  const manager={user:{id:'gm',role:'admin',email:'gm@example.test'},employee:null,role:'admin',roleCatalogue};
  const host=await staff(s,'host','hotesse',roleCatalogue);
  await s.Customer.create({id:'chain',business_name:'Douala chain',is_active:true});
  await s.Customer.create({id:'branch',business_name:'Akwa',parent_id:'chain',is_active:true});
  await s.Product.create({id:'cup',sku:'FRAISE-330',name:'Fraise à boire 330g',inventory_type:'assembly',unit_of_measure:'ea',selling_price:500,is_active:true});
  await s.Warehouse.create({id:'finished',name:'Cold room',code:'FG',warehouse_type:'cold_room',is_active:true});
  await s.StockBalance.create({id:'remaining',warehouse_id:'finished',product_id:'cup',quantity:52,unit_cost:275,total_value:14300,qc_status:'approved'});
  for(const [id,account_number,account_type,normal_balance] of [['ar','1210','asset','debit'],['revenue','4110','revenue','credit'],['tax','2210','liability','credit']]){
    await s.Account.create({id,name:id,account_number,account_type,normal_balance,is_posting:true,is_active:true});
  }
  await postInvoice(s,'commercial-supply','branch','driver',date);
  await deliver(s,'branch',date,48);
  await s.StockMovement.create({id:'physical-delivery',product_id:'cup',movement_date:date,quantity:48,unit:'ea',movement_type:'customer_delivery',status:'approved',source_warehouse_id:'finished',document_type:'SalesOrder',document_id:'order-branch'});
  const {location}=await field(manager,{action:'assignCustomerHotesse',customerId:'branch',employeeIds:['host'],expectedEmployeeIds:[],requestKey:randomUUID()});
  const prepare=()=>field(host,{action:'prepareOutletVisit',locationId:location.id,visitDate:date});
  const books=async()=>Object.fromEntries(await Promise.all(['Invoice','FieldSale','JournalEntry','JournalLine','StockBalance','StockMovement'].map(async name=>[name,await s[name].filter({},'id',100)])));
  const original=await books();
  assert.deepEqual([original.Invoice.length,original.JournalEntry.length,original.JournalLine.length,original.StockBalance.length,original.StockMovement.length],[1,1,3,1,1]);
  assert.equal(original.StockBalance[0].quantity,52);
  const save=async(action,sold,closing,reason)=>{
    const {report,snapshotKey}=await prepare();
    const {report:saved}=await field(host,{action,locationId:location.id,visitDate:date,snapshotKey,requestKey:randomUUID(),
      ...(report&&{reportId:report.id,revision:report.revision}),...(reason&&{correctionReason:reason}),lines:[{product_id:'cup',sold_quantity:sold,damaged_quantity:0,quantity:closing,observed_price:500}]});
    assert.deepEqual(await books(),original,action+' must preserve the commercial and warehouse records');
    return saved;
  };
  const decide=async(action,report,notes)=>{
    const {report:saved}=await field(manager,{action,reportId:report.id,revision:report.revision,notes,requestKey:randomUUID()});
    assert.deepEqual(await books(),original,action+' must preserve the commercial and warehouse records');
    return saved;
  };
  const earnings=async()=>{const {earnings}=await field(host,{action:'employeeDashboard'});return [earnings.eligible_sales,earnings.pending_sales,earnings.commission,earnings.estimated_total];};
  const prepared=await prepare();
  assert.deepEqual(prepared.deliveries.map(d=>[d.date,d.document_number,d.lines[0].product_id,d.lines[0].quantity]),[[date,'SO-branch','cup',48]]);
  assert.deepEqual([prepared.products[0].opening_quantity,prepared.products[0].retail_price,prepared.products[0].price_source],[48,500,'erp']);
  const draft=await save('saveOutletVisitDraft',30,'');
  assert.equal(draft.status,'draft');assert.deepEqual(await earnings(),[0,0,0,30000]);
  const sent=await save('submitOutletVisit',30,18);
  assert.equal(sent.sales_total,15000);assert.deepEqual(await earnings(),[0,15000,0,30000]);
  const returned=await decide('returnOutletVisit',sent,'Verify the remaining shelf count.');
  assert.equal(returned.status,'returned');assert.equal(returned.return_reason,'Verify the remaining shelf count.');
  assert.deepEqual(await earnings(),[0,0,0,30000]);
  const confirmed=await decide('reviewOutletVisit',await save('submitOutletVisit',30,18),'Count checked.');
  assert.equal(confirmed.status,'reviewed');assert.deepEqual(await earnings(),[15000,0,750,30750]);
  const corrected=await save('submitOutletVisit',29,19,'One unopened unit was counted as sold.');
  assert.equal(corrected.last_confirmed.sales_total,15000);
  assert.deepEqual(await earnings(),[15000,14500,750,30750]);
  const final=await decide('reviewOutletVisit',corrected,'Correction checked.');
  assert.deepEqual(await earnings(),[14500,0,725,30725]);
  assert.ok(final.revision_history.some(event=>event.before?.sales_total===15000&&event.after?.sales_total===14500));
  assert.equal(final.lines[0].delivered_to_branch_quantity,48);
  await field(manager,{action:'assignCustomerHotesse',customerId:'branch',employeeIds:[],expectedEmployeeIds:['host'],requestKey:randomUUID()});
  assert.deepEqual((await field(host,{action:'employeeDashboard'})).locations,[]);
  const historical=await field(host,{action:'prepareOutletVisit',reportId:final.id,locationId:location.id,visitDate:date});
  assert.equal(historical.historicalOnly,true);assert.deepEqual(historical.deliveries,[]);
  assert.equal(historical.report.id,final.id);assert.equal(historical.products[0].supplied_quantity,48);
  await assert.rejects(prepare,/not assigned/i);
  const archivedCorrection=await field(host,{action:'submitOutletVisit',reportId:final.id,revision:final.revision,locationId:location.id,visitDate:date,snapshotKey:historical.snapshotKey,
    requestKey:randomUUID(),correctionReason:'Original paper report confirms the customer bought 30.',lines:[{product_id:'cup',sold_quantity:30,damaged_quantity:0,quantity:18,observed_price:500}]});
  assert.equal(archivedCorrection.report.last_confirmed.sales_total,14500);
  await decide('reviewOutletVisit',archivedCorrection.report,'Original sheet verified.');
  assert.deepEqual(await earnings(),[15000,0,750,30750]);

});
