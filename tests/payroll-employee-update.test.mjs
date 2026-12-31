import test from 'node:test';
import assert from 'node:assert/strict';
import {fieldEarnings,employeeEarningsForPeriod} from '../src/server/domain/field-earnings.js';
import {fieldCompensation,hotesseEarnings} from '../src/lib/field-compensation.js';
import {fixture,date} from './helpers/cashier.mjs';
import {payrollAction,payrollWorkspace} from '../src/server/domain/payroll-workspace.js';
import {canOpenFieldPath} from '../src/lib/permissions.js';
import {moduleForPath} from '../src/server/domain/role-catalogue.js';
import {modulesForRole,APP_MODULES} from '../src/lib/appModules.js';
const gm={user:{id:'gm',role:'admin',email:'gm@example.test'},role:'admin'};
async function setup(){
 const f=await fixture(),s=f.entities;await s.Employee.update('cashier',{full_name:'Idelle',role:'warehouse_manager',base_salary:125000});
 const call=body=>payrollAction(s,gm,body),run=await call({action:'create',requestKey:crypto.randomUUID(),month:Number(date.slice(5,7)),year:Number(date.slice(0,4))}),line=(await s.PayrollLine.filter({payroll_id:run.id}))[0];
 const revision=async()=>(await s.PayrollRun.get(run.id)).payroll_revision;
 const review=async()=>call({action:'reviewLine',runId:run.id,lineId:line.id,revision:await revision(),changes:{base_salary:120000,allowances:0,variable_pay:0,unpaid_time_amount:0,statutory_deductions:0,other_deductions:0,adjustment_reason:'Reviewed current contract and attendance',adjustment_reference:'STAFF-PAYROLL-SHEET',statutory_reviewed:true}});
 return {...f,s,call,run,line,revision,review};
}
test('payroll uses current employee roles and salaries, includes each employee once and defaults to hierarchy order',async()=>{
 const f=await fixture(),s=f.entities;await s.Employee.update('cashier',{full_name:'Idelle',role:'cashier',base_salary:125000,staff_role_assignments:[{role_key:'warehouse_manager',from_date:'2026-01-01',notes:'Rotating'}]});
 for(const [id,name,role,salary] of [['host','Hostesse','hotesse',50000],['pm','Operations','production_manager',200000],['boss','Manager','admin',300000]])await s.Employee.create({id,full_name:name,role,base_salary:salary,status:'active'});
 const run=await payrollAction(s,gm,{action:'create',requestKey:crypto.randomUUID(),month:Number(date.slice(5,7)),year:Number(date.slice(0,4))}),data=await payrollWorkspace(s,gm,run.id);
 assert.deepEqual(data.lines.map(line=>line.employee_role),['admin','production_manager','cashier','hotesse']);
 assert.equal(data.lines.filter(line=>line.employee_id==='cashier').length,1);assert.equal(data.lines.find(line=>line.employee_id==='cashier').requested_base_salary,125000);
});
test('employee changes flag an unapproved payslip; syncing preserves GM adjustments and requires renewed review',async()=>{
 const f=await setup();await f.review();await f.s.Employee.update('cashier',{role:'cashier',base_salary:130000});
 let data=await payrollWorkspace(f.s,gm,f.run.id);assert.equal(data.lines[0].employee_data_changed,true);assert.equal(data.lines[0].employee_role,'cashier');assert.equal(data.lines[0].net_pay,120000);
 await assert.rejects(f.call({action:'approve',runId:f.run.id,revision:await f.revision()}),/Employee information changed/);
 await f.s.Employee.create({id:'new-person',full_name:'New Production Assistant',role:'employee',base_salary:60000,status:'active'});
 const result=await f.call({action:'syncEmployees',runId:f.run.id,revision:await f.revision()});assert.equal(result.added,1);assert.equal(result.updated,1);
 data=await payrollWorkspace(f.s,gm,f.run.id);const line=data.lines.find(line=>line.employee_id==='cashier');
 assert.equal(line.requested_base_salary,130000);assert.equal(line.base_salary,120000);assert.equal(line.net_pay,120000);assert.equal(line.payroll_reviewed_by,'');assert.equal(line.employee_data_changed,false);assert.equal(data.lines.length,2);
 const retry=await f.call({action:'syncEmployees',runId:f.run.id,revision:await f.revision()});assert.equal(retry.reused,true);assert.equal((await f.s.PayrollLine.filter({payroll_id:f.run.id})).length,2);
});
test('an earned month includes hires up to its last day, skips later hires on creation and sync, and tolerates missing start dates',async()=>{
 const {entities:s}=await fixture(),call=body=>payrollAction(s,gm,body);
 const hire=(id,start_date)=>s.Employee.create({id,full_name:id,status:'active',role:'employee',base_salary:100,start_date});
 await hire('last-day','2024-02-29');await hire('next-month','2024-03-01');
 const run=await call({action:'create',requestKey:crypto.randomUUID(),year:2024,month:2});
 const names=async runId=>(await s.PayrollLine.filter({payroll_id:runId})).map(line=>line.employee_name).sort();
 assert.deepEqual(await names(run.id),['Cashier','last-day']);
 await hire('new-eligible','2024-02-01');await hire('new-later','2024-03-05');
 const synced=await call({action:'syncEmployees',runId:run.id,revision:run.payroll_revision});
 assert.equal(synced.added,1);assert.deepEqual(await names(run.id),['Cashier','last-day','new-eligible']);
 const march=await call({action:'create',requestKey:crypto.randomUUID(),year:2024,month:3});
 assert.deepEqual(await names(march.id),['Cashier','last-day','new-eligible','new-later','next-month']);
});
test('an existing payslip with a later start date survives recalculation and sync for a documented review',async()=>{
 const {entities:s}=await fixture(),call=body=>payrollAction(s,gm,body);
 await s.Employee.update('cashier',{base_salary:500});
 const run=await call({action:'create',requestKey:crypto.randomUUID(),year:2024,month:2});
 const [line]=await s.PayrollLine.filter({payroll_id:run.id});
 await s.Employee.update('cashier',{start_date:'2024-03-15',base_salary:750});
 const {lines:[flagged]}=await payrollWorkspace(s,gm,run.id);
 assert.equal(flagged.start_after_payroll_month,'2024-03-15');assert.equal(flagged.employee_data_changed,true);
 const recalculated=await call({action:'recalculate',runId:run.id,revision:run.payroll_revision});
 assert.equal(recalculated.total_gross,500);assert.deepEqual(await s.PayrollLine.get(line.id),line);
 const {run:synced}=await call({action:'syncEmployees',runId:run.id,revision:recalculated.payroll_revision});
 const retained=await s.PayrollLine.get(line.id);
 assert.equal(retained.requested_base_salary,500);assert.equal(retained.gross_pay,500);
 const {run:reviewed}=await call({action:'reviewLine',runId:run.id,lineId:line.id,revision:synced.payroll_revision,changes:{
   base_salary:0,allowances:0,variable_pay:0,unpaid_time_amount:0,statutory_deductions:0,other_deductions:0,
   statutory_reviewed:true,adjustment_reason:'Employment began the following month',adjustment_reference:'TEST-CONTRACT',
 }});
 assert.equal(reviewed.total_gross,0);assert.equal((await s.PayrollLine.get(line.id)).payroll_reviewed_by,gm.user.id);
});
test('unreviewed salary requests refresh from employees while posted payroll and payments remain unchanged',async()=>{
 const f=await setup();await f.s.Employee.update('cashier',{base_salary:140000});await f.call({action:'syncEmployees',runId:f.run.id,revision:await f.revision()});
 let line=await f.s.PayrollLine.get(f.line.id);assert.equal(line.base_salary,140000);assert.equal(line.requested_base_salary,140000);
 await f.s.PayrollRun.update(f.run.id,{status:'posted'});const original=await f.s.PayrollLine.get(f.line.id),payments=await f.s.Payment.filter({});
 await f.s.Employee.update('cashier',{base_salary:150000,role:'cashier'});await payrollWorkspace(f.s,gm,f.run.id);
 assert.deepEqual(await f.s.PayrollLine.get(f.line.id),original);assert.deepEqual(await f.s.Payment.filter({}),payments);
 await assert.rejects(f.call({action:'syncEmployees',runId:f.run.id,revision:await f.revision()}),/Approved payroll/);
});
test('employee changes made while a payslip is open cannot be acknowledged using an older employee fingerprint',async()=>{
 const f=await setup(),data=await payrollWorkspace(f.s,gm,f.run.id);await f.s.Employee.update('cashier',{base_salary:130000});
 await assert.rejects(f.call({action:'reviewLine',runId:f.run.id,lineId:f.line.id,revision:await f.revision(),expectedEmployeeFingerprint:data.lines[0].employee_current_fingerprint,changes:{}}),{status:409});
});
test('Payroll lives in Employee Dashboard and Cashier access remains limited to that section',()=>{
 const path='/team-workspaces?section=payroll';assert.equal(moduleForPath(path),'payroll');assert.equal(canOpenFieldPath('cashier',path),true);assert.equal(canOpenFieldPath('cashier','/team-workspaces?section=people'),false);assert.equal(canOpenFieldPath('cashier','/team-workspaces?section=roles'),false);assert.equal(canOpenFieldPath('commercial',path),false);
 assert.equal(APP_MODULES.some(module=>module.key==='payroll'),false);assert.ok(modulesForRole('cashier',['cashier','payroll']).some(module=>module.key==='team_workspaces'&&module.path===path));assert.ok(modulesForRole('admin',null).some(module=>module.key==='team_workspaces'));
});

const closing=(overrides={})=>({
 id:'close-1',report_type:'daily_sales',employee_id:'host',visit_date:date,status:'reviewed',reviewed_by:'manager',reviewed_at:date+'T18:00:00Z',
 lines:[{product_id:'yogurt',sold_quantity:8,observed_price:250,sales_value:2000}],sales_total:2000,...overrides,
});
test('field pay defaults respect configured contracts, rates and custom field role templates',()=>{
 assert.equal(fieldCompensation({role:'driver'}),null);
 assert.deepEqual(fieldCompensation({role:'salesperson',base_salary:0}),{base_salary:75000,commission_rate_percent:5,basis:'acquired_revenue'});
 assert.deepEqual(fieldCompensation({role:'weekend_host',access_template:'hotesse'}),{base_salary:30000,commission_rate_percent:5,basis:'confirmed_reports'});
 assert.deepEqual(fieldCompensation({role:'hotesse',base_salary:41000,commission_rate_percent:0}),{base_salary:41000,commission_rate_percent:0,basis:'confirmed_reports'});
});
test('only reconciled priced daily closings pay a hôtesse, legacy closings credit the reporting employee, and allocations cannot be duplicated',()=>{
 const host={id:'host',role:'hotesse'},legacy=closing(),split=closing({id:'split',employee_id:'coworker',
   commission_allocations:[{employee_id:'host',sales_total:750},{employee_id:'coworker',sales_total:1250}]}),
   invalidAllocation=closing({id:'invalid-split',commission_allocations:[{employee_id:'host',sales_total:2000},{employee_id:'host',sales_total:0}]}),
   unpriced=closing({id:'unpriced',lines:[{sold_quantity:8,observed_price:null,sales_value:2000}]}),
   pending=closing({id:'pending',status:'submitted'}),retail=closing({id:'retail',report_type:'retail_sale'}),
   unconfirmed=closing({id:'no-reviewer',reviewed_by:''}),inconsistent=closing({id:'inconsistent',sales_total:2500});
 assert.deepEqual(hotesseEarnings(host,[legacy,legacy,split,inconsistent,invalidAllocation,unpriced,pending,retail,unconfirmed]),
   {...fieldCompensation(host),eligible_sales:2750,commission:137.5,count:2,estimated_total:30137.5,pending_sales:2000,pending_count:1});
});
test('confirmed daily sales refresh open payslips exactly once, protect reviewed overrides, and never rewrite posted payroll',async()=>{
 const {entities:s}=await fixture();
 await s.Employee.update('cashier',{role:'hotesse',base_salary:0});
 const call=body=>payrollAction(s,gm,body),run=await call({action:'create',requestKey:crypto.randomUUID(),year:Number(date.slice(0,4)),month:Number(date.slice(5,7))});
 const line=(await s.PayrollLine.filter({payroll_id:run.id}))[0];
 const revision=async()=>(await s.PayrollRun.get(run.id)).payroll_revision;
 const sync=async()=>call({action:'syncEmployees',runId:run.id,revision:await revision()});
 const review=async variable_pay=>call({action:'reviewLine',runId:run.id,lineId:line.id,revision:await revision(),changes:{
   base_salary:30000,allowances:0,variable_pay,unpaid_time_amount:0,other_deductions:0,statutory_deductions:0,statutory_reviewed:true,
   adjustment_reason:'Confirmed monthly pay with sales sheet',adjustment_reference:'DEC-PAYROLL',
 }});
 const report=await s.OutletVisit.create(closing({employee_id:'cashier',status:'submitted'}));
 assert.equal(line.gross_pay,30000);assert.equal((await sync()).reused,true);
 await s.OutletVisit.update(report.id,{status:'reviewed'});
 await assert.rejects(review(0),{status:409});
 await sync();const earned=await s.PayrollLine.get(line.id);
 assert.equal(earned.sales_earnings.commission,100);assert.equal(earned.variable_pay,100);assert.equal(earned.requested_gross_pay,30100);
 assert.equal((await sync()).reused,true);await review(150);
 await s.OutletVisit.create(closing({employee_id:'cashier'}));
 await assert.rejects(call({action:'approve',runId:run.id,revision:await revision()}),{status:409});
 await sync();const refreshed=await s.PayrollLine.get(line.id);
 assert.equal(refreshed.sales_earnings.commission,200);assert.equal(refreshed.requested_gross_pay,30200);
 assert.equal(refreshed.gross_pay,30150);assert.equal(refreshed.variable_pay,150);assert.equal(refreshed.payroll_reviewed_by,'');
 await s.PayrollRun.update(run.id,{status:'posted'});
 await s.OutletVisit.create(closing({employee_id:'cashier'}));const posted=await payrollWorkspace(s,gm,run.id);
 assert.equal(posted.lines[0].sales_earnings.commission,200);assert.equal(posted.lines[0].employee_data_changed,false);
 assert.deepEqual(await s.PayrollLine.get(line.id),refreshed);
});

test('existing confirmed closing keeps original retail employees shares on both their personal dashboards and payroll without modifying the source',async()=>{
 const {entities:s}=await fixture(),one={id:'host',role:'hotesse'},two={id:'afternoon',role:'hotesse'},period={from:date,to:date};
 const confirmed=await s.OutletVisit.create(closing({location_id:'branch',employee_id:two.id}));
 await s.OutletVisit.create({report_type:'retail_sale',location_id:'branch',visit_date:date,employee_id:one.id,lines:[{product_id:'yogurt',sold_quantity:3}]});
 for(const staff of [[one],[two],[one,two]]){
   const pay=await fieldEarnings(s,staff,period);
   for(const employee of staff)assert.equal(pay.get(employee.id).eligible_sales,employee.id===one.id?750:1250);
 }
 assert.deepEqual(await s.OutletVisit.get(confirmed.id),confirmed);
});

test('employees viewing a finalized month see their own booked gross and source shares, and old payslips never borrow current rates or sales',async()=>{
 const {entities:s}=await fixture(),employee={id:'cashier',role:'hotesse'},period={from:date.slice(0,8)+'01',to:date};
 const run=await s.PayrollRun.create({period_name:date.slice(0,7),status:'posted'});
 const source={employee_id:'cashier',source_key:'OutletVisit:abc',document_id:'abc',reference:'abc',date,type:'daily_report',eligible_amount:200000,document_amount:520000,confirmed_by:'private-reviewer',revision:3};
 const historical=await s.PayrollLine.create({payroll_id:run.id,employee_id:employee.id,base_salary:30000,gross_pay:40000,variable_pay:10000,
   sales_earnings:{basis:'confirmed_reports',commission_rate_percent:5,eligible_sales:200000,commission:10000,count:1,sources:[source]}});
 await s.PayrollLine.create({payroll_id:run.id,employee_id:'someone-else',gross_pay:31000,sales_earnings:{sources:[{source_key:'foreign-source'}]}});
 const final=await employeeEarningsForPeriod(s,{...employee,base_salary:52000,commission_rate_percent:9},period);
 assert.deepEqual([final.finalized,final.finalized_gross,final.eligible_sales,final.commission,final.commission_rate_percent],[true,40000,200000,10000,5]);
 assert.deepEqual(final.sources.map(s=>s.document_id),['abc']);assert.equal(final.sources[0].confirmed_by,undefined);assert.equal(final.sources[0].document_amount,undefined);
 await s.PayrollLine.update(historical.id,{sales_earnings:null});
 const legacy=await employeeEarningsForPeriod(s,employee,period);
 assert.deepEqual([legacy.finalized_gross,legacy.commission_rate_percent,legacy.eligible_sales,legacy.commission,legacy.sources],[40000,null,null,null,null]);
});
