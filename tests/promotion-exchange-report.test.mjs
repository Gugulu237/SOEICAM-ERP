import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, user} from './helpers/cashier.mjs';
import {isReadOnlyFunction} from '../src/lib/function-actions.js';
import {promotionExchangeReport} from '../src/server/domain/promotion-exchange-report.js';

const period = {action:'promotionExchangeReport',from:'2024-01-01',to:'2025-12-31'};
function giveaway(owner,customer,document,date,value) {
  return {document_type:'Degustation',document_id:document,movement_type:'promotional_issue',status:'approved',
    movement_date:date,employee_id:owner,product_id:'sample-item',product_name:'Example sample',quantity:1,total_value:value,
    customer_id:customer,customer_name:customer ? 'Saved outlet' : '',employee_name:owner,journal_id:'old-cost'};
}

test('multi-year customer history retains archived branches, every page, unknown costs and the exact inclusive dates',async()=>{
  const {client,entities:s} = await fixture(), gm={id:'gm',role:'admin'};
  const branch=await s.Customer.create({business_name:'Branch',parent_id:'customer-a',is_active:false});
  await s.Customer.update('customer-a',{business_name:'Parent',is_active:false});
  for (let i=0;i<205;i++) await s.StockMovement.create(giveaway('other',branch.id,'voucher-'+i,'2024-01-01',175.25));
  await s.StockMovement.create(giveaway('other',branch.id,'voucher-0','2025-01-01',undefined));
  await s.StockMovement.create(giveaway('other','', 'samples','2025-12-31',0));
  await s.StockMovement.create(giveaway('other',branch.id,'past','2023-12-31',10));
  await s.StockMovement.create(giveaway('other',branch.id,'future','2026-01-01',20));
  const {records,costs_visible} = await promotionExchangeReport(client,gm,period);
  assert.equal(isReadOnlyFunction('fieldOps',period.action),true);
  assert.equal(records.length,207); assert.equal(new Set(records.map(r=>r.id)).size,207);
  assert.equal(records.filter(r=>r.value===175.25 && r.group_id==='customer-a' && r.group_name==='Parent' && r.location_id===branch.id).length,205);
  assert.equal(records.find(row=>row.date==='2025-01-01').value,null);
  assert.equal(records.find(row=>row.date==='2025-12-31').group_id,'');
  assert.equal(records.find(row=>row.date==='2025-12-31').value,0);
  assert.equal(costs_visible,true);
  await assert.rejects(promotionExchangeReport(client,gm,{from:'2025-02-29',to:'2025-12-31'}));
  await assert.rejects(promotionExchangeReport(client,gm,{from:'2026-01-01',to:'2025-12-31'}));
});

test('an imported exchange without a replacement-date field uses its recorded completion in Cameroon',async()=>{
  const {client,entities:s}=await fixture();
  const old={status:'replaced',customer_id:'customer-a',quantity:2,product_id:'p',replaced_at:'2025-01-31T23:15:00.000Z'};
  await s.SpoilageRecord.create(old);
  await s.SpoilageRecord.create({...old,record_type:'field_expired_request'});
  await s.SpoilageRecord.create({...old,status:'reported'});
  const report=day=>promotionExchangeReport(client,{id:'gm',role:'admin'},{from:day,to:day});
  assert.equal((await report('2025-01-31')).records.length,0);
  const {records}=await report('2025-02-01');
  assert.equal(records.length,1);assert.equal(records[0].date,'2025-02-01');assert.equal(records[0].quantity,2);
  assert.equal(records[0].value,null);
});

test('company financial scope requires a real accountant or GM and personal history cannot be escalated by parameters, templates or modules',async()=>{
  const {client,entities:s} = await fixture();
  const date='2025-03-01';
  await s.StockMovement.create(giveaway('other','customer-a','other',date,111));
  await s.StockMovement.create(giveaway('cashier','customer-a','mine',date,222));
  const exchange={record_type:'field_expired_return',status:'replaced',customer_id:'customer-a',
    product_id:'p',product_name:'Finished',quantity:5,replacement_date:date,replacement_cost:1234,journal_id:'sensitive-journal'};
  await s.SpoilageRecord.create({...exchange,recorded_by:user.id,commercial_id:'other'});
  await s.SpoilageRecord.create({...exchange,recorded_by:'someone-else',commercial_id:'other'});
  await s.SpoilageRecord.create({...exchange,recorded_by:'someone-else',commercial_id:'cashier'});
  await s.Employee.update('cashier',{role:'custom-job',access_template:'warehouse_manager',assigned_role:'custom-job',allowed_modules:['accounting','inventory']});
  const own=await promotionExchangeReport(client,user,period);
  assert.equal(own.costs_visible,false);assert.equal(own.employeeId,'cashier');assert.equal(own.allEmployees,false);
  assert.equal(own.records.length,3);
  assert.ok(own.records.every(row=>row.value===null && !('journal_id' in row) && !('replacement_cost' in row) && !('cost' in row)));
  assert.ok(own.records.every(row=>row.reference!=='other'));
  await assert.rejects(promotionExchangeReport(client,user,{...period,allEmployees:true}),{status:403});
  await assert.rejects(promotionExchangeReport(client,user,{...period,employeeId:'other'}),{status:403});
  await s.Employee.update('cashier',{access_template:'admin'});
  await assert.rejects(promotionExchangeReport(client,user,period),{status:403});
  await s.Employee.update('cashier',{role:'warehouse_manager',assigned_role:'accountant',access_template:'warehouse_manager'});
  const aggregate=await promotionExchangeReport(client,user,period);
  assert.equal(aggregate.costs_visible,true);assert.equal(aggregate.records.length,5);
  assert.deepEqual(aggregate.records.filter(row=>row.kind==='degustation').map(row=>row.value).sort(),[111,222]);
  assert.ok(aggregate.records.filter(row=>row.kind==='exchange').every(row=>row.value===null));
  await s.Employee.update('cashier',{status:'inactive'});
  await assert.rejects(promotionExchangeReport(client,user,period),{status:403});
  await s.Employee.update('cashier',{status:'active',user_id:'unrelated-login'});
  await assert.rejects(promotionExchangeReport(client,user,period),{status:403});
});
