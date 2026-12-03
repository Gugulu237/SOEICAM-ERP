import {fixtureSaleSlip} from './helpers/sale-slip.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {AsyncLocalStorage} from 'node:async_hooks';
import {PGlite} from '@electric-sql/pglite';
import {fixture,date,request,functionRoute} from './helpers/cashier.mjs';
import {salesOrderAction} from '../src/server/domain/sales-orders.js';
import {recordOutletExpiryReceipt} from '../src/server/domain/outlet-expiry-receipts.js';
import {loadOutletReplacementRows,reviewOutletReplacement} from '../src/server/domain/outlet-replacement-obligations.js';
import {replacementDigest} from '../src/server/domain/outlet-replacement-evidence.js';
import {recordOutletReplacementDelivery} from '../src/server/domain/outlet-replacement-fulfillment.js';

const manager={id:'gm',role:'admin',full_name:'Test Manager'},pointKey='customer:customer-a', product_id='product-a';
const daysAgo=n=>new Date(Date.parse(date+'T12:00:00Z')-n*86400000).toISOString().slice(0,10);
async function setup(db,collectionDate=date) {
  const env=await fixture(db),s=env.entities;
  env.client.auth.me=async()=>manager;
  env.client.entities.Employee.filter=s.Employee.filter;
  // Production stores keep client-supplied IDs for protected audit records.
  const create=s.AuditLog.create;
  s.AuditLog.create=async value=>{
    if(!value.id)return create(value);
    if(db)await db.query('INSERT INTO fixture_entity VALUES ($1,$2,$3)',['AuditLog',value.id,JSON.stringify(value)]);
    else {assert.ok(!env.rows.AuditLog.some(row=>row.id===value.id));env.rows.AuditLog.push(structuredClone(value));}
    return structuredClone(value);
  };
  await s.Employee.update('cashier',{role:'employee'});
  await s.Warehouse.update('factory',{warehouse_type:'cold_room'});
  const pool=await s.Warehouse.create({name:'Central pool',warehouse_type:'general',central_inventory_pool:true,is_active:true});
  const mode={enabled:true,policy:'central-company-stock-v1',central_warehouse_id:pool.id,effective_date:daysAgo(7),activation_id:'CIA-'+'a'.repeat(64)};
  await s.CompanySettings.update('settings',{company_name:'Test Producer',next_invoice_number:1,centralized_inventory:mode});
  await s.AuditLog.create({id:mode.activation_id,action:'activate_central_inventory',module:'inventory',entity_type:'CompanySettings',
    entity_id:'settings',audit_source:'server_verified',user_id:manager.id,centralized_inventory_policy:mode.policy,centralized_inventory_activation:mode});
  await s.Product.update(product_id,{inventory_account_id:'inventory',cogs_account_id:'cogs'});
  const stock=(lot,quantity,total_value)=>s.StockBalance.create({warehouse_id:'factory',product_id,lot_number:lot,qc_status:'approved',
    expiry_date:'2099-01-02',quantity,unit_cost:100,total_value});
  await stock('SOLD',6,600);
  await salesOrderAction(env.client,manager,{action:'recordSuppliedOrder',sourceType:'company',sellerId:'cashier',customerId:'customer-a',date:collectionDate,
    requestKey:crypto.randomUUID(),receiptFileUris:fixtureSaleSlip(manager.id),paymentType:'credit',expectedTotal:3000,
    lines:[{product_id,quantity:6,unit_price:500,discount_pct:0}],replacementsDeclared:false,stockReplacements:[]});
  const collect=async(quantity,due,ref)=>{
    const {record}=await recordOutletExpiryReceipt(env.client,manager,{action:'recordOutletExpiryReceipt',date:collectionDate,requestKey:crypto.randomUUID(),
      customerId:'customer-a',reference:ref,lines:[{product_id,quantity,replacement_due_quantity:due}]});
    return record.lines[0].spoilage_id;
  };
  const receipt=await collect(4,3,'COLLECT-A'),receipt2=await collect(2,2,'COLLECT-B');
  const held=await s.StockBalance.create({warehouse_id:'factory',product_id,quantity:10,total_value:100,unit_cost:10,lot_number:'ON-HOLD',qc_status:'quarantine'});
  const fresh=await stock('FRESH',5,205.11);
  const body={action:'recordOutletReplacementDelivery',pointKey,requestKey:crypto.randomUUID(),reference:'RPL-TEST',lines:[{receipt_line_id:receipt,quantity:2}]};
  return {...env,s,receipt,receipt2,held,fresh,body,write:input=>recordOutletReplacementDelivery(env.client,manager,input||body),
    read:()=>loadOutletReplacementRows(s,{pointKey})};
}

test('a physical delivery debits the replacement expense and credits stock at its issued value, preserving the original receipt',async()=>{
  const f=await setup(),{s,body}=f;
  const before=structuredClone(f.rows);
  assert.deepEqual((await f.read()).map(row=>[row.status,row.issued_quantity,row.remaining_quantity]).sort(),[['pending',0,2],['pending',0,3]]);
  const first=await f.write();
  assert.equal(first.reused,false);assert.equal(first.lines[0].quantity,2);
  assert.equal((await s.StockBalance.get(f.fresh.id)).total_value,123.07);
  assert.deepEqual(await s.StockBalance.get(f.held.id),f.held);
  assert.deepEqual(await s.SpoilageRecord.get(f.receipt),before.SpoilageRecord.find(r=>r.id===f.receipt));
  for(const name of ['Invoice','InvoiceLine','SalesOrder','Customer','Payment','CashCollection','TreasuryTransaction'])assert.deepEqual(f.rows[name],before[name],name);
  const delivery=await s.SpoilageRecord.get(first.lines[0].id);
  const exp=(await s.PostingRule.filter({rule_key:'customer_replacement_expense'}))[0].account_id;
  const ledger=await s.JournalLine.filter({journal_id:delivery.journal_id});
  assert.deepEqual(ledger.map(l=>[l.account_id,l.debit,l.credit]),[[exp,82.04,0],['inventory',0,82.04]]);
  assert.equal(delivery.outlet_replacement_receipt_line_id,f.receipt);
  assert.equal((await s.StockMovement.filter({document_id:delivery.id})).length,1);
  const after=structuredClone(f.rows);
  assert.equal((await f.write()).reused,true);
  await assert.rejects(f.write({...body,lines:[{receipt_line_id:f.receipt,quantity:1}]}),/request key/i);
  await assert.rejects(f.write({...body,requestKey:crypto.randomUUID()}),/reference is already/);
  await assert.rejects(f.write({...body,reference:'SECOND',requestKey:crypto.randomUUID()}),/outstanding balance/);
  assert.deepEqual(f.rows,after);
  const partial=(await f.read()).find(l=>l.id===f.receipt);
  assert.deepEqual([partial.status,partial.issued_quantity,partial.remaining_quantity],['partial',2,1]);
  const second=await f.write({...body,reference:'RPL-2',requestKey:crypto.randomUUID(),lines:[
    {receipt_line_id:f.receipt,quantity:1},{receipt_line_id:f.receipt2,quantity:2},
  ]});
  assert.equal(second.lines.length,2);
  assert.deepEqual((await f.read()).map(l=>l.status),['fulfilled','fulfilled']);
  assert.equal((await s.Account.get(exp)).balance,205.11);
  assert.equal((await s.StockBalance.get(f.fresh.id)).quantity,0);
});

test('an unauthorized, cross-point, future, closed-period or conflicting delivery cannot consume a receipt',async()=>{
  const f=await setup(),{s,body}=f, branch=await s.CustomerLocation.create({customer_id:'customer-a',name:'West outlet',is_active:true});
  await assert.rejects(recordOutletReplacementDelivery(f.client,{role:'user',id:'unknown'},body));
  await assert.rejects(f.write({...body,pointKey:'location:'+branch.id}),/outstanding balance/);
  await assert.rejects(f.write({...body,date:'2099-12-01'}),/today/);
  await s.AccountingPeriod.update('period',{status:'locked'});
  await assert.rejects(f.write(),/closed or locked/);
  await s.AccountingPeriod.update('period',{status:'open'});
  const d=await f.write(),actual=await s.SpoilageRecord.get(d.lines[0].id);
  await s.JournalEntry.update(actual.journal_id,{status:'reversed'});
  await assert.rejects(f.write(),/Reconcile/);
  assert.equal((await f.read()).find(l=>l.id===f.receipt).status,'blocked');
  assert.equal((await s.StockBalance.get(f.fresh.id)).quantity,3);
});

test('prior delivery dates require the collected stock and verified historical quantity and carrying value',async()=>{
  const db=new PGlite();
  try {
    const f=await setup(db,daysAgo(3)),route=await functionRoute();globalThis.__cashierClient=f.client;
    globalThis.__cashierTransaction=async fn=>{await db.exec('BEGIN');try{const out=await fn();await db.exec('COMMIT');return out;}
      catch(error){await db.exec('ROLLBACK');throw error;}};
    const call=day=>route(request({...f.body,date:day}),{params:Promise.resolve({name:'fieldOps'})});
    const state=async()=>(await db.query('SELECT * FROM fixture_entity ORDER BY entity,id')).rows;
    const expectFailure=async(day,match)=>{const before=await state(),result=await call(day);
      assert.equal(result.status,400);assert.match((await result.json()).error,match);assert.deepEqual(await state(),before);};
    await expectFailure(daysAgo(8),/activation/);
    await expectFailure(daysAgo(4),/collection/);
    // The present stock could have been assembled today. The signed flow refuses to guess.
    const receipt=await f.s.StockMovement.create({product_id,document_type:'ProductionOrder',document_id:'TEST-PRODUCTION',
      movement_type:'production_output',movement_date:date,lot_number:'FRESH',expiry_date:'2099-01-02',destination_warehouse_id:'factory',
      quantity:5,total_value:205.11,status:'approved'});
    await expectFailure(daysAgo(2),/stock history/);
    // This extra receipt would have repriced the partial issue even though the closing stock reconciles.
    await f.s.StockMovement.update(receipt.id,{quantity:4,total_value:160,movement_date:daysAgo(3)});
    const later=await f.s.StockMovement.create({...receipt,id:undefined,quantity:1,total_value:45.11,movement_date:date});
    await expectFailure(daysAgo(2),/stock history/);
    await f.s.StockMovement.deleteMany({id:later.id});
    // A subsequent recorded issue at the same cost can safely be replayed.
    await f.s.StockMovement.update(receipt.id,{quantity:6,total_value:246.13});
    await f.s.StockMovement.create({product_id,document_type:'SalesOrder',document_id:'SALE-AFTER',movement_type:'customer_delivery',
      movement_date:daysAgo(1),lot_number:'FRESH',expiry_date:'2099-01-02',source_warehouse_id:'factory',quantity:1,total_value:41.02,status:'approved'});
    const posted=await call(daysAgo(2)),payload=await posted.json();assert.equal(posted.status,200,JSON.stringify(payload));
    assert.equal(payload.date,daysAgo(2));
    const row=await f.s.SpoilageRecord.get(payload.lines[0].id);
    assert.equal(row.replacement_date,daysAgo(2));assert.equal(row.replacement_cost,82.04);
    assert.equal((await f.s.JournalEntry.get(row.journal_id)).entry_date,daysAgo(2));
  }finally{await db.close();delete globalThis.__cashierClient;delete globalThis.__cashierTransaction;}
});

test('a previously undocumented replacement balance can only be delivered on or after its confirmation date',async()=>{
  const f=await setup(null,daysAgo(3));
  const source=f.rows.SpoilageRecord.find(row=>row.id===f.receipt);
  const audit=f.rows.AuditLog.find(row=>row.id===source.outlet_expiry_receipt_id);
  const proof=audit.outlet_expiry_proof;
  proof.record.policy='outlet-expiry-receipt-v1';
  for(const line of [...proof.record.lines,...proof.spoilage,source])delete line.replacement_due_quantity;
  audit.outlet_expiry_checksum=replacementDigest(proof);
  const review=await reviewOutletReplacement(f.client,manager,{pointKey,receiptLineId:source.id,owedQuantity:2,
    requestKey:crypto.randomUUID(),note:'Sales point confirmed two outstanding today.'});
  assert.equal(review.row.eligible_from,date);
  const before=structuredClone(f.rows);
  await assert.rejects(f.write({...f.body,date:daysAgo(1)}),/confirmed replacement review/);
  assert.deepEqual(f.rows,before);
  assert.equal((await f.write()).lines[0].quantity,2);
});

test('a failure after issuing the first of two replacement lines rolls back the entire delivery through the HTTP route',async()=>{
  const db=new PGlite();
  try{
    const f=await setup(db),route=await functionRoute();globalThis.__cashierClient=f.client;
    globalThis.__cashierTransaction=async fn=>{await db.exec('BEGIN');try{const result=await fn();await db.exec('COMMIT');return result;}
      catch(e){await db.exec('ROLLBACK');throw e;}};
    const state=async()=>(await db.query('SELECT * FROM fixture_entity ORDER BY entity,id')).rows;
    await f.s.StockBalance.update(f.fresh.id,{quantity:2,total_value:100});
    const before=await state();
    const input={...f.body,lines:[{receipt_line_id:f.receipt,quantity:2},{receipt_line_id:f.receipt2,quantity:2}]};
    const send=()=>route(request(input),{params:Promise.resolve({name:'fieldOps'})});
    const failed=await send();assert.equal(failed.status,400);assert.match((await failed.json()).error,/Insufficient stock/);
    assert.deepEqual(await state(),before);
    await f.s.StockBalance.update(f.fresh.id,{quantity:4,total_value:200});
    const success=await send();assert.equal(success.status,200);assert.equal((await success.json()).lines.length,2);
  }finally{await db.close();delete globalThis.__cashierClient;delete globalThis.__cashierTransaction;}
});

test('competing delivery requests consume an obligation once and simultaneous retries share the posted receipt', async () => {
  const db = new PGlite(), current = new AsyncLocalStorage();
  const store = {
    exec:(...args) => (current.getStore() || db).exec(...args),
    query:(...args) => (current.getStore() || db).query(...args),
  };
  try {
    const f = await setup(store), route = await functionRoute();
    globalThis.__cashierClient = f.client;
    const send = body => route(request(body),{params:Promise.resolve({name:'fieldOps'})});
    async function submitTogether(first, second) {
      let arrivals = 0, release;
      const ready = new Promise(resolve => {release = resolve;});
      globalThis.__cashierTransaction = async fn => {
        if (++arrivals === 2) release();
        await ready;
        // Both requests entered the HTTP write route. PGlite queues their
        // transactions on its single connection; each sees committed data.
        return db.transaction(async tx => {
          await tx.exec('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
          return current.run(tx,fn);
        });
      };
      const result = await Promise.all([send(first),send(second)]);
      assert.equal(arrivals,2);
      return result;
    }
    const independent = await submitTogether(f.body,{...f.body,requestKey:crypto.randomUUID(),reference:'OTHER-SLIP'});
    assert.deepEqual(independent.map(r=>r.status).sort(),[200,409]);
    assert.match((await independent.find(r=>r.status===409).json()).error,/outstanding balance/);
    const same = {...f.body,requestKey:crypto.randomUUID(),reference:'RPL-RETRY',
      lines:[{receipt_line_id:f.receipt2,quantity:2}]};
    const responses = await submitTogether(same,same);
    assert.deepEqual(responses.map(r=>r.status),[200,200]);
    const saved = await Promise.all(responses.map(r=>r.json()));
    assert.deepEqual(saved.map(r=>r.reused).sort(),[false,true]);
    assert.equal(saved[0].id,saved[1].id);

    const delivered = await f.s.SpoilageRecord.filter({record_type:'outlet_replacement_delivery'});
    assert.equal(delivered.length,2);
    assert.equal((await f.s.StockBalance.get(f.fresh.id)).quantity,1);
    const scope = {$in:delivered.map(r=>r.id)};
    assert.equal((await f.s.StockMovement.filter({document_type:'SpoilageRecord',document_id:scope})).length,2);
    assert.equal((await f.s.JournalEntry.filter({source_document_type:'SpoilageRecord',source_document_id:scope})).length,2);
    assert.equal((await f.s.AuditLog.filter({action:'record_outlet_replacement_delivery'})).length,2);
    const balances = await f.read();
    assert.deepEqual(balances.map(r=>r.remaining_quantity).sort(),[0,1]);
  } finally {
    await db.close();
    delete globalThis.__cashierClient;
    delete globalThis.__cashierTransaction;
  }
});
