import {fixtureSaleSlip} from './helpers/sale-slip.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {date, fixture} from './helpers/cashier.mjs';
import {salesOrderAction} from '../src/server/domain/sales-orders.js';
import {recordOutletExpiryReceipt} from '../src/server/domain/outlet-expiry-receipts.js';
import {loadOutletReplacementRows, reviewOutletReplacement} from '../src/server/domain/outlet-replacement-obligations.js';

const manager = {id:'test-manager',role:'admin',full_name:'Test manager'};
const pointKey = 'customer:customer-a';
const stockTables = ['StockMovement','StockBalance','JournalEntry','JournalLine','Invoice','Payment','TreasuryTransaction','SpoilageRecord'];
function stockSnapshot(env) {return structuredClone(Object.fromEntries(stockTables.map(name => [name,env.rows[name]])));}

async function setup() {
  const env = await fixture(), {client,entities:s} = env;
  const collectionDay = new Date(Date.parse(date) - 86400000).toISOString().slice(0,10);
  client.auth.me = async () => manager;
  client.entities.Employee.filter = s.Employee.filter;
  const create = s.AuditLog.create;
  s.AuditLog.create = async input => {
    if (!input.id) return create(input);
    assert.ok(!env.rows.AuditLog.some(row => row.id === input.id));
    env.rows.AuditLog.push(structuredClone(input));
    return structuredClone(input);
  };
  await s.Employee.update('cashier',{role:'employee'});
  await s.CompanySettings.update('settings',{company_name:'Test producer',next_invoice_number:1});
  await s.Warehouse.update('factory',{warehouse_type:'finished_goods'});
  await s.Product.update('product-a',{name:'Test yogurt',unit_of_measure:'ea',storage_unit:'ea',cogs_account_id:'cogs',
    inventory_account_id:'inventory',current_cost:40,selling_price:500,components:[]});
  await s.StockBalance.create({warehouse_id:'factory',product_id:'product-a',quantity:24,unit_cost:40,total_value:960,
    lot_number:'TEST-LOT',qc_status:'approved',expiry_date:'2099-01-01'});
  const supply = customerId => salesOrderAction(client, manager, {action:'recordSuppliedOrder',sourceType:'warehouse',warehouseId:'factory',sellerId:'cashier',
    customerId,date:collectionDay,requestKey:randomUUID(),receiptFileUris:fixtureSaleSlip(manager.id),paymentType:'credit',expectedTotal:6000,
    lines:[{product_id:'product-a',quantity:12,unit_price:500,discount_pct:0}],replacementsDeclared:false,stockReplacements:[]});
  await supply('customer-a');
  const collect = async (due, reference, customerId='customer-a') => (await recordOutletExpiryReceipt(client,manager,{action:'recordOutletExpiryReceipt',
    customerId,date:collectionDay,requestKey:randomUUID(),reference,
    lines:[{product_id:'product-a',quantity:4,recovered:[],replacement_due_quantity:due}]})).record;
  return {...env,s,collect,supply,collectionDay,read:(options={pointKey}) => loadOutletReplacementRows(s,options)};
}

// Model the actual v1 storage format to verify an upgrade reads the original
// immutable proof and keeps the later accountant decision as a separate event.
function legacy(env, record) {
  const stable = v => Array.isArray(v) ? v.map(stable) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key,stable(v[key])])) : v;
  const event = env.rows.AuditLog.find(e => e.id === record.id);
  const proof = event.outlet_expiry_proof;
  proof.record.policy = 'outlet-expiry-receipt-v1';
  for (const line of [...proof.record.lines,...proof.spoilage, ...env.rows.SpoilageRecord.filter(r=>r.outlet_expiry_receipt_id === record.id)]) {
    delete line.replacement_due_quantity;
  }
  event.outlet_expiry_checksum = createHash('sha256').update(JSON.stringify(stable(proof))).digest('hex');
  return structuredClone(event);
}

test('replacement board retains source receipts, counts only owed units and isolates the selected point and lines',async()=>{
  const env=await setup(), first=await env.collect(2,'PARTIAL-PROMISE'), second=await env.collect(0,'NO-PROMISE');
  const ids=[first,second].map(record=>record.lines[0].spoilage_id);
  const before=stockSnapshot(env),rows=await env.read();
  assert.ok(rows.every(row=>row.eligible_from===env.collectionDay));
  assert.deepEqual(rows.map(r=>[r.reference,r.collected_quantity,r.owed_quantity,r.issued_quantity,r.remaining_quantity,r.status]).sort(),
    [['NO-PROMISE',4,0,0,0,'not_required'],['PARTIAL-PROMISE',4,2,0,2,'pending']]);
  assert.deepEqual(await env.read({pointKey:'location:unknown',receiptLineIds:ids}),[]);
  assert.deepEqual(await env.read({pointKeys:[],receiptLineIds:ids}),[]);
  assert.deepEqual(await env.read({pointKeys:['location:unknown'],pointKey,receiptLineIds:ids}),[]);
  assert.deepEqual((await env.read({receiptLineIds:[ids[0]]})).map(r=>r.receipt_id),[first.id]);
  assert.deepEqual(stockSnapshot(env),before);
  assert.equal(JSON.stringify(rows).includes('original_cost'),false);
});

test('legacy collections require one explicit accountant review; confirmation makes no stock, ledger or receipt changes',async()=>{
  const env=await setup(), first=await env.collect(4,'OLD-SLIP'), second=await env.collect(4,'OLD-OTHER');
  const original=legacy(env,first); legacy(env,second);
  const id=first.lines[0].spoilage_id,other=second.lines[0].spoilage_id;
  const request={action:'reviewOutletReplacement',pointKey,receiptLineId:id,requestKey:randomUUID(),owedQuantity:2,note:'Two units still to deliver per signed slip.'};
  const review = body => reviewOutletReplacement(env.client,manager,body);
  const before=stockSnapshot(env);
  assert.deepEqual((await env.read()).map(r=>[r.status,r.remaining_quantity,r.eligible_from]),[['review',null,null],['review',null,null]]);
  for (const change of [{owedQuantity:5},{owedQuantity:-1},{owedQuantity:1.5},{note:' '},{pointKey:'customer:unknown'}]) {
    await assert.rejects(review({...request,...change}));
  }
  await assert.rejects(reviewOutletReplacement(env.client,{id:'cashier-login',role:'user'},request));
  const {row,reused}=await review(request);
  assert.equal(reused,false); assert.equal(row.remaining_quantity,2); assert.equal(row.status,'pending');
  assert.equal(row.eligible_from,date,'the historical balance is confirmed as of the review date');
  assert.ok(row.eligible_from > row.date);
  assert.deepEqual(await review(request),{row,reused:true});
  await assert.rejects(review({...request,requestKey:randomUUID(),owedQuantity:4}),/already/);
  await assert.rejects(review({...request,receiptLineId:other}),/Review the original/);
  assert.equal((await review({...request,receiptLineId:other,requestKey:randomUUID(),owedQuantity:0})).row.status,'not_required');
  assert.deepEqual(stockSnapshot(env),before); assert.deepEqual(await env.s.AuditLog.get(first.id),original);
  assert.equal((await env.read({pointKey,receiptLineIds:[id]}))[0].remaining_quantity,2);
  const audit=env.rows.AuditLog.find(e=>e.action==='review_outlet_replacement' && e.entity_id===id);
  audit.outlet_expiry_replacement_review.owed_quantity=4;
  assert.equal((await env.read({receiptLineIds:[id]}))[0].status,'blocked');
  await assert.rejects(review(request));
});

test('a changed collection or missing delivery evidence blocks further issues only on affected lines',async()=>{
  const env=await setup(), first=await env.collect(4,'CHECK-SLIP'), second=await env.collect(4,'OK-SLIP');
  const id=first.lines[0].spoilage_id;
  await env.s.SpoilageRecord.update(id,{replacement_due_quantity:2});
  assert.deepEqual((await env.read()).map(r=>[r.reference,r.status]).sort(),[['CHECK-SLIP','blocked'],['OK-SLIP','pending']]);
  await env.s.SpoilageRecord.update(id,{replacement_due_quantity:4});
  const batch={action:'record_outlet_replacement_delivery',outlet_replacement_point_key:pointKey,
    outlet_replacement_record:{lines:[{receipt_line_id:id,id:'missing-issued-line'}]}};
  await env.s.AuditLog.create(batch);
  const rows=await env.read();
  assert.deepEqual(rows.find(r=>r.id===id).remaining_quantity,null);
  assert.equal(rows.find(r=>r.receipt_id===second.id).status,'pending');
});

test('an unreadable delivery slip holds only the branch whose fulfilled quantities cannot be identified',async()=>{
  const env = await setup(), original = await env.collect(3,'MAIN');
  const branch = await env.s.Customer.create({business_name:'Test Branch',parent_id:'customer-a',is_active:true,balance:0,credit_limit:10000});
  await env.supply(branch.id);
  const other = await env.collect(4,'BRANCH',branch.id);
  await env.s.AuditLog.create({action:'record_outlet_replacement_delivery',outlet_replacement_point_key:pointKey,
    outlet_replacement_record:{lines:null}});
  const rows = await env.read({pointKeys:[pointKey,'customer:'+branch.id,...Array.from({length:210},(_,i)=>'customer:test-'+i)]});
  assert.deepEqual(rows.map(row=>[row.receipt_id,row.status]).sort(),[[original.id,'blocked'],[other.id,'pending']].sort());
});
