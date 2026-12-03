import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { fixture, date, user, functionRoute, request } from './helpers/cashier.mjs';
import { recordOutletExpiryReceipt } from '../src/server/domain/outlet-expiry-receipts.js';
import { outletExpiryWorkspace } from '../src/server/domain/outlet-expiry-workspace.js';
import { postJournal } from '../src/server/domain/field-ops.js';
import { centralDegustationAction } from '../src/server/domain/central-degustation.js';
import { promotionExchangeReport } from '../src/server/domain/promotion-exchange-report.js';

// A supplier, retailer and two branches whose receipts have already left FG.
// No recovery test relies on a quantity remaining in the dispatch warehouse.
async function setup(db,{eastCupCost=631.75}={}) {
  const env=await fixture(db), s=env.entities;
  for (const [name,entity] of Object.entries(s)) {
    const make=entity.create;
    entity.create=async input=>{
      if (!input.id) return make(input);
      const row=structuredClone(input);
      if(db) await db.query('INSERT INTO fixture_entity VALUES ($1,$2,$3)',[name,row.id,JSON.stringify(row)]);
      else {assert.ok(!env.rows[name].some(r=>r.id===row.id),'duplicate '+name+' id');env.rows[name].push(row);}
      return structuredClone(row);
    };
  }
  await s.Employee.update('cashier',{full_name:'Accountant',role:'warehouse_manager',assigned_role:'accountant',access_template:'warehouse_manager',allowed_modules:['inventory','accounting'],status:'active'});
  env.client.entities.Employee.filter=s.Employee.filter;
  await s.Customer.update('customer-a',{business_name:'Example Retail'});
  const shop=await s.CustomerLocation.create({name:'Example East',customer_id:'customer-a',is_active:true});
  const west=await s.Customer.create({business_name:'Example West',parent_id:'customer-a',is_active:true});
  const warehouse=await s.Warehouse.create({name:'Reusable packaging',warehouse_type:'packaging',is_active:true});
  const packGl=await s.Account.create({account_number:'TEST-PACK',name:'Packaging inventory',account_type:'asset',normal_balance:'debit',is_active:true,is_posting:true,balance:0,currency:'XAF'});
  await s.PostingRule.create({rule_key:'packaging_inventory',account_id:packGl.id,is_active:true});
  await s.Account.update('cogs',{balance:5000});
  const cup=await s.Product.create({name:'500g cup',inventory_type:'packaging',material_group:'Packaging',unit_of_measure:'ea',storage_unit:'ea',current_cost:18.75,standard_cost:18.75,inventory_account_id:packGl.id,is_active:true,configuration_status:'ready'});
  const bottle=await s.Product.create({...cup,id:'pkg-bottle',name:'250g bottle',current_cost:11.25,standard_cost:11.25});
  const sticker=await s.Product.create({...cup,id:'pkg-sticker',name:'500g sticker',current_cost:1});
  const fg={inventory_type:'assembly',configuration_status:'ready',is_active:true,unit_of_measure:'ea',storage_unit:'ea',selling_price:499,
    current_cost:120,cost_price:120,cogs_account_id:'cogs',inventory_account_id:'inventory'};
  await s.Product.update('product-a',{...fg,name:'Finished cup',components:[{component_type:'product',product_id:cup.id,quantity:1,unit:'ea',recover_on_exchange:true},
    {component_type:'product',product_id:sticker.id,quantity:1,unit:'ea',recover_on_exchange:false}]});
  const drink=await s.Product.create({...fg,name:'Finished bottle',components:[{component_type:'product',product_id:bottle.id,quantity:1,unit:'ea',recover_on_exchange:true}]});
  async function delivered(customer_id,location_id,amounts) {
    const order=await s.SalesOrder.create({customer_id,location_id,order_date:date,delivery_date:date,status:'invoiced'});
    const invoice=await s.Invoice.create({customer_id,location_id,sales_order_id:order.id,invoice_date:date,status:'posted'});
    let sale=0,cost=0;
    for(const [product_id,quantity] of amounts) {
      const cogs_total=product_id==='product-a' && location_id===shop.id?eastCupCost:quantity*(product_id==='product-a'?90.25:44.5);
      const unit_cost=cogs_total/quantity;
      const line={product_id,quantity,unit:'ea',unit_price:499,tax_amount:0,total:499*quantity};
      sale+=line.total;cost+=cogs_total;
      await s.SalesOrderLine.create({...line,order_id:order.id,delivered_quantity:quantity});
      await s.InvoiceLine.create({...line,invoice_id:invoice.id,unit_cost,cogs_total});
      await s.StockMovement.create({product_id,quantity,unit:'ea',movement_date:date,movement_type:'customer_delivery',
        document_type:'SalesOrder',document_id:order.id,status:'approved',lot_number:'Lot-'+order.id,source_warehouse_id:'factory',unit_cost,total_value:cogs_total});
    }
    const {journal}=await postJournal(env.client.asServiceRole,{entryDate:date,sourceModule:'sales',sourceDocumentType:'Invoice',sourceDocumentId:invoice.id,
      description:'Sale to Example Retail',userId:user.id,lines:[
        {account_id:'receivable',debit:sale,credit:0,party_type:'customer',party_id:customer_id},
        {account_id:'revenue',debit:0,credit:sale,description:'Sales revenue'},
        {account_id:'cogs',debit:cost,credit:0,description:'Cost of goods sold'},
        {account_id:'inventory',debit:0,credit:cost,description:'Inventory released'},
      ]});
    await s.SalesOrder.update(order.id,{invoice_id:invoice.id});
    await s.Invoice.update(invoice.id,{journal_id:journal.id,subtotal:sale,total:sale,balance:sale});
    return {order,invoice,journal};
  }
  const eastDelivery=await delivered('customer-a',shop.id,[['product-a',7],[drink.id,3]]);
  // Real ERP stores a branch delivery either on its own customer id or on
  // the parent customer with a branch id as its delivery point.
  await delivered('customer-a',west.id,[['product-a',12]]);
  const key=crypto.randomUUID(),body={action:'recordOutletExpiryReceipt',date,requestKey:key,reference:'SLIP-EAST-1',customerId:'customer-a',
    locationId:shop.id,warehouseId:warehouse.id,usableConfirmed:true,lines:[
      {product_id:'product-a',quantity:4,recovered:[{product_id:cup.id,quantity:2}]},
      {product_id:drink.id,quantity:2,recovered:[]},
    ]};
  return {...env,s,shop,west,cup,bottle,sticker,drink,warehouse,packGl,body,eastDelivery,post:(input=body)=>recordOutletExpiryReceipt(env.client,user,input),
    workspace:(pointKey)=>outletExpiryWorkspace(env.client,user,{action:'outletExpiryWorkspace',pointKey,date})};
}
const snapshot=async s=>Object.fromEntries(await Promise.all(['SalesOrder','SalesOrderLine','Invoice','InvoiceLine','Customer','StockMovement','StockBalance','Account','PostingRule','SpoilageRecord','JournalEntry','JournalLine','CashCollection','AuditLog','CompanySettings'].map(async name=>[name,await s[name].list()])));
const available=(workspace,id)=>workspace.products.find(p=>p.id===id)?.available_quantity || 0;

test('only physically recovered containers enter designated stock; returns never issue or restore saleable FG or charge COGS twice',async()=>{
  const f=await setup();
  const changed=await f.s.Account.create({account_type:'cogs',normal_balance:'debit',is_posting:true,is_active:true,balance:0,name:'New cost of sales'});
  await f.s.Product.update('product-a',{cogs_account_id:changed.id});
  // Recovered cups have their own asset even if the SKU has no purchase-stock mapping.
  await f.s.Product.update(f.cup.id,{inventory_account_id:''});
  const [purchaseRule]=await f.s.PostingRule.filter({rule_key:'packaging_inventory'});
  await f.s.PostingRule.update(purchaseRule.id,{is_active:false});
  const cupChoice=(await f.workspace('location:'+f.shop.id)).products.find(p=>p.id==='product-a').packaging.find(p=>p.product_id===f.cup.id);
  assert.equal(cupChoice.can_recover,true);
  const before=await snapshot(f.s),response=await f.post();
  assert.equal(response.record.customer_id,'customer-a');assert.equal(response.record.location_id,f.shop.id);
  assert.equal(response.record.lines.length,2);assert.equal(response.record.recovered_value,37.5);
  assert.equal(response.record.original_cost,450);assert.equal(response.record.expired_loss,412.5);
  assert.equal(response.record.warehouse_id,f.warehouse.id);
  const after=await snapshot(f.s);
  for(const name of ['SalesOrder','SalesOrderLine','Invoice','InvoiceLine','Customer','CashCollection']) assert.deepEqual(after[name],before[name],name);
  const isFg=row=>['product-a',f.drink.id].includes(row.product_id);
  assert.deepEqual(after.StockBalance.filter(isFg),before.StockBalance.filter(isFg));
  assert.deepEqual(after.StockMovement.filter(isFg),before.StockMovement.filter(isFg));
  assert.deepEqual(await f.s.Account.get('inventory'),before.Account.find(a=>a.id==='inventory'));
  const quantities=after.StockBalance.filter(r=>r.product_id===f.cup.id);
  assert.equal(quantities.length,1);assert.equal(quantities[0].warehouse_id,f.warehouse.id);assert.equal(quantities[0].quantity,2);
  assert.equal(quantities[0].total_value,37.50);assert.equal(quantities[0].qc_status,'approved');
  assert.equal(after.StockBalance.some(r=>[f.bottle.id,f.sticker.id].includes(r.product_id)),false);
  const j=after.JournalEntry.find(j=>j.id===response.record.journal_id);
  assert.ok(j);assert.equal(j.status,'posted');assert.equal(j.posted_by,user.id);
  const lines=after.JournalLine.filter(l=>l.journal_id===j.id);
  const loss=after.Account.find(a=>a.name==='Expired Loss');
  assert.ok(loss);assert.equal(loss.id,response.record.loss_account_id);assert.equal(loss.account_type,'expense');
  const recoveredAccount=after.Account.find(a=>a.name==='Recovered Packaging');
  assert.ok(recoveredAccount);
  assert.equal(quantities[0].inventory_recovery_account_id,recoveredAccount.id);
  assert.equal(after.StockMovement.find(m=>m.movement_type==='packaging_recovery_receipt').inventory_account_id,recoveredAccount.id);
  assert.equal(lines.length,3);assert.equal(lines.find(l=>l.account_id===recoveredAccount.id)?.debit,37.5);
  assert.equal(lines.find(l=>l.account_id===loss.id)?.debit,412.5);
  assert.equal(lines.find(l=>l.account_id==='cogs')?.credit,450);
  assert.equal((await f.s.Account.get('cogs')).balance,before.Account.find(a=>a.id==='cogs').balance-450);
  assert.equal(loss.balance,412.5);assert.equal(recoveredAccount.balance,37.5);
  assert.equal((await f.s.Account.get(f.packGl.id)).balance,0);
  for(const line of response.record.lines) {
    assert.equal(line.replacement_due_quantity,line.quantity);
    assert.equal((await f.s.SpoilageRecord.get(line.spoilage_id)).replacement_due_quantity,line.quantity);
    assert.equal(line.cost_allocations.reduce((n,a)=>n+a.value,0),line.original_cost);
    assert.ok(line.cost_allocations.every(a=>a.journal_id===f.eastDelivery.journal.id && a.source_id===f.eastDelivery.order.id));
  }
  assert.equal(available(await f.workspace('location:'+f.shop.id),'product-a'),3);
  assert.equal(available(await f.workspace('customer:'+f.west.id),'product-a'),12);
});

test('zero recovered packaging reclassifies the entire original cost; repeated receipts share one loss account',async()=>{
  const f=await setup(),before=await snapshot(f.s);
  const result=await f.post({...f.body,warehouseId:'',lines:[{product_id:'product-a',quantity:7,recovered:[]}]});
  assert.ok(result.record.id);assert.equal(result.record.recovered_value,0);
  assert.equal((await f.s.Account.filter({name:'Recovered Packaging'})).length,0);
  const after=await snapshot(f.s);
  for(const name of ['StockBalance','StockMovement','Invoice','InvoiceLine','Customer']) assert.deepEqual(after[name],before[name],name);
  assert.equal(result.record.expired_loss,631.75);assert.equal(result.record.original_cost,631.75);
  const journalLines=after.JournalLine.filter(l=>l.journal_id===result.record.journal_id);
  assert.equal(journalLines.length,2);assert.equal(journalLines.find(l=>l.account_id==='cogs').credit,631.75);
  assert.equal(journalLines.find(l=>l.account_id===result.record.loss_account_id).debit,631.75);
  assert.equal(available(await f.workspace('location:'+f.shop.id),'product-a'),0);
  await assert.rejects(f.post({...f.body,requestKey:crypto.randomUUID(),reference:'ANOTHER-RECEIPT'}));
  assert.deepEqual(await snapshot(f.s),after);
  const next=await f.post({...f.body,warehouseId:'',reference:'SLIP-EAST-2',requestKey:crypto.randomUUID(),lines:[{product_id:f.drink.id,quantity:1,recovered:[]}]});
  assert.equal(next.record.loss_account_id,result.record.loss_account_id);assert.equal(next.record.expired_loss,44.50);
  assert.equal((await f.s.Account.get(next.record.loss_account_id)).balance,676.25);
  assert.equal((await f.s.Account.filter({name:'Expired Loss'})).length,1);
});

test('same request replays one receipt; changed contents and a new key for the same physical reference never recover twice',async()=>{
  const f=await setup(),first=await f.post(),committed=await snapshot(f.s);
  const replay=await f.post();assert.equal(replay.record.id,first.record.id);assert.equal(replay.reused,true);
  await assert.rejects(f.post({...f.body,lines:[{product_id:'product-a',quantity:1,recovered:[]}]}));
  await assert.rejects(f.post({...f.body,requestKey:crypto.randomUUID()}));
  assert.deepEqual(await snapshot(f.s),committed);
});

test('replacement decisions at collection are bounded, auditable and create no extra stock issue',async()=>{
  const f=await setup(),lines=f.body.lines.map((line,i)=>({...line,replacement_due_quantity:i?0:3})),before=await snapshot(f.s);
  for(const invalid of [-1,5,1.5,null,'']){
    await assert.rejects(f.post({...f.body,lines:[{...lines[0],replacement_due_quantity:invalid},lines[1]]}));
  }
  assert.deepEqual(await snapshot(f.s),before);
  const {record}=await f.post({...f.body,lines});
  for(const row of record.lines){
    const due=row.product_id==='product-a'?3:0;
    assert.equal(row.replacement_due_quantity,due);
    assert.equal((await f.s.SpoilageRecord.get(row.spoilage_id)).replacement_due_quantity,due);
  }
  assert.ok((await f.post({...f.body,lines})).reused);
  await assert.rejects(f.post({...f.body,lines:[{...lines[0],replacement_due_quantity:1},lines[1]]}),e=>e.status===409);
  const posted=await snapshot(f.s);
  assert.deepEqual(posted.StockMovement.filter(m=>m.movement_type!=='packaging_recovery_receipt'),before.StockMovement);
  await f.s.SpoilageRecord.update(record.lines[0].spoilage_id,{replacement_due_quantity:1});
  await assert.rejects(f.post({...f.body,lines}),e=>e.status===409);
});

test('retrying a pre-tracking receipt preserves its original fingerprint and unknown replacement status',async()=>{
  const f=await setup(),{record}=await f.post(),audit=await f.s.AuditLog.get(record.id);
  const proof=audit.outlet_expiry_proof;
  proof.record.policy='outlet-expiry-receipt-v1';
  for(const row of [...proof.record.lines,...proof.spoilage,...f.rows.SpoilageRecord])delete row.replacement_due_quantity;
  const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
  const hash=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
  const {action,...originalRequest}=f.body;
  originalRequest.lines=[...originalRequest.lines].sort((a,b)=>a.product_id.localeCompare(b.product_id));
  await f.s.AuditLog.update(audit.id,{outlet_expiry_proof:proof,outlet_expiry_checksum:hash(proof),outlet_expiry_fingerprint:hash(originalRequest)});
  const before=await snapshot(f.s),retry=await f.post();
  assert.equal(retry.reused,true);
  assert.ok(retry.record.lines.every(line=>!Object.hasOwn(line,'replacement_due_quantity')));
  await assert.rejects(f.post({...f.body,lines:f.body.lines.map(line=>({...line,replacement_due_quantity:line.quantity}))}),e=>e.status===409);
  assert.deepEqual(await snapshot(f.s),before);
});

test('the accountant register shows separate verified expenses and matching journal references for a return and a tasting',async()=>{
  const {accountantStockRegister}=await import('../src/server/domain/accountant-stock-register.js');
  const f=await setup(),s=f.s,returned=(await f.post()).record;
  const central=await s.Warehouse.create({name:'Company unsold stock',warehouse_type:'general',is_active:true,central_inventory_pool:true});
  const config={policy:'central-company-stock-v1',enabled:true,effective_date:date,activation_id:'CIA-'+'a'.repeat(64),central_warehouse_id:central.id};
  await s.CompanySettings.update('settings',{centralized_inventory:config});
  await s.AuditLog.create({id:config.activation_id,user_id:'gm',action:'activate_central_inventory',module:'inventory',entity_type:'CompanySettings',entity_id:'settings',
    audit_source:'server_verified',centralized_inventory_policy:config.policy,centralized_inventory_activation:config});
  await s.StockBalance.create({product_id:f.drink.id,warehouse_id:central.id,lot_number:'TASTING',quantity:5,unit_cost:64.5,total_value:322.5,qc_status:'approved',expiry_date:'2099-01-01'});
  await s.PostingRule.create({rule_key:'marketing_degustation_expense',account_id:'expense',is_active:true});
  const tasting=(await centralDegustationAction(f.client,user,{action:'recordCentralDegustation',accountingEntry:true,requestKey:crypto.randomUUID(),lines:[{product_id:f.drink.id,quantity:2}]})).record;
  const before=await snapshot(s),view=await accountantStockRegister(f.client,user,{action:'accountantStockRegister'});
  assert.equal(view.records.length,2);const expiry=view.records.find(r=>r.id===returned.id),issue=view.records.find(r=>r.id===tasting.id);
  assert.equal(expiry.kind,'return');assert.equal(expiry.date,date);assert.equal(expiry.expense,412.5);assert.equal(expiry.recovered_value,37.5);
  assert.equal(expiry.original_cost,450);assert.equal(expiry.journal_id,returned.journal_id);assert.equal(expiry.quantity,6);assert.match(expiry.point,/East/);
  assert.equal(issue.kind,'tasting');assert.equal(issue.expense,129);assert.equal(issue.quantity,2);assert.equal(issue.journal_id,tasting.journal_id);
  const report = await promotionExchangeReport(f.client,user,{from:date,to:date});
  assert.equal(report.allEmployees,true);assert.equal(report.costs_visible,true);
  assert.deepEqual(report.records.map(r => [r.kind,r.value,r.quantity]).sort(),[['degustation',129,2],['return',412.5,6]]);
  const collection=report.records.find(r => r.kind==='return');
  assert.equal(collection.group_id,'customer-a');assert.equal(collection.location_id,f.shop.id);
  assert.equal(collection.original_cost,450);assert.equal(collection.recovered_value,37.5);
  assert.equal(collection.lines.length,2);assert.deepEqual(collection.lines.flatMap(r=>r.recovered).map(r=>[r.product_id,r.quantity,r.value]),[[f.cup.id,2,37.5]]);
  assert.equal(report.records.find(r=>r.kind==='degustation').group_id,'');
  assert.deepEqual((await promotionExchangeReport(f.client,user,{from:'1999-01-01',to:'2000-12-31'})).records,[]);
  assert.deepEqual(await snapshot(s),before);
  const posted=(await s.JournalLine.filter({journal_id:returned.journal_id,account_id:returned.loss_account_id}))[0];
  await s.JournalLine.update(posted.id,{debit:posted.debit+1});
  const flagged=(await accountantStockRegister(f.client,user,{action:'accountantStockRegister'})).records;
  await assert.rejects(promotionExchangeReport(f.client,user,{from:date,to:date}),error=>error.status===409);
  assert.deepEqual(flagged.find(r=>r.id===returned.id),{id:returned.id,kind:'return',needs_review:true});
  assert.equal(flagged.find(r=>r.id===tasting.id).expense,129);
});

test('partial returns of an indivisible carrying value use every cent of the original issue exactly once',async()=>{
  const f=await setup(undefined,{eastCupCost:100}),posted=[];
  for(let i=0;i<7;i++){
    const result=await f.post({...f.body,reference:'SLIP-'+i,requestKey:crypto.randomUUID(),warehouseId:'',lines:[{product_id:'product-a',quantity:1,recovered:[]}]});
    posted.push(Math.round(result.record.expired_loss*100));
  }
  assert.equal(posted.reduce((a,b)=>a+b,0),10000);
  assert.ok(posted.every(cents=>cents>0));
  assert.equal(available(await f.workspace('location:'+f.shop.id),'product-a'),0);
});

async function correctedCashSale(f,{cashReversalAccount='till-gl'}={}) {
  const {s,eastDelivery:{order,invoice,journal:current}}=f;
  const editId=crypto.randomUUID();
  const currentLines=await s.JournalLine.filter({journal_id:current.id});
  const oldLines=currentLines.map(({account_id,debit,credit,description,party_type,party_id})=>({
    account_id:account_id==='receivable'?'till-gl':account_id,debit,credit,description,party_type,party_id,
  }));
  const post=(sourceDocumentType,sourceDocumentId,description,lines)=>postJournal(f.client.asServiceRole,{
    entryDate:date,userId:user.id,sourceModule:'sales',sourceDocumentType,sourceDocumentId,description,lines,
  });
  // Rebuild a previously edited invoice. The posting API for new sales
  // intentionally disallows a second invoice journal on an existing source.
  const {journal:previous}=await post('Invoice','','Original cash sale',oldLines);
  const {journal:reversal}=await post('PostedSaleEditReversal',editId,'Reverse incorrect cash posting',
    oldLines.map(line=>({...line,account_id:line.account_id==='till-gl'?cashReversalAccount:line.account_id,
      debit:line.credit,credit:line.debit,description:'Reverse incorrect cash posting: '+line.description})));
  await s.JournalEntry.update(previous.id,{source_document_id:invoice.id,status:'reversed',reversed_by_journal:reversal.id});
  await s.JournalEntry.update(reversal.id,{sale_edit_id:editId,reversal_of:previous.id});
  await s.JournalEntry.update(current.id,{sale_edit_id:editId,previous_journal_id:previous.id});
  const marker={version:1,revision:1,id:editId,date,reference:'Test receipt',reason:'Customer purchased on credit',
    recorded_by:user.id,recorded_at:date+'T12:00:00Z',previous_journal_id:previous.id,journal_id:current.id,
    reversal_journal_id:reversal.id,treasury_reversal_id:'test-cash-reversal',stock_layers:await s.StockMovement.filter({document_type:'SalesOrder',document_id:order.id})};
  await s.Invoice.update(invoice.id,{posted_sale_edit:marker});
  await s.SalesOrder.update(order.id,{posted_sale_edit:marker,sales_supply_journal_id:current.id});
  const audit=await s.AuditLog.create({action:'edit_posted_sale',module:'sales',entity_type:'Invoice',entity_id:invoice.id,
    user_id:user.id,result:{invoice_id:invoice.id,journal_id:current.id,reversal_journal_id:reversal.id}});
  return {previous,reversal,current,marker,audit};
}

test('a cash-to-credit sale correction retains the proven delivery cost for a partial return with recovered cups',async()=>{
  const f=await setup(),edit=await correctedCashSale(f);
  const ws=await f.workspace('location:'+f.shop.id);
  assert.equal(available(ws,'product-a'),7);
  const before=await snapshot(f.s),{record}=await f.post(),after=await snapshot(f.s);
  assert.equal(record.original_cost,450);
  assert.equal(record.recovered_value,37.50);
  assert.equal(record.expired_loss,412.50);
  assert.ok(record.lines.flatMap(line=>line.cost_allocations).every(a=>a.journal_id===edit.current.id));
  assert.equal(available(await f.workspace('location:'+f.shop.id),'product-a'),3);
  for(const table of ['Invoice','InvoiceLine','SalesOrder','SalesOrderLine','CashCollection'])assert.deepEqual(after[table],before[table]);
  for(const table of ['JournalEntry','JournalLine','StockMovement']){
    assert.deepEqual(after[table].filter(row=>before[table].some(old=>old.id===row.id)),before[table]);
  }
  assert.equal((await f.post()).reused,true);
  assert.deepEqual(await snapshot(f.s),after);
});

test('two active postings, an unlinked reversal or changed stock evidence cannot authorize a return',async()=>{
  for(const damage of [
    (f,e)=>f.s.JournalEntry.update(e.previous.id,{status:'posted',reversed_by_journal:''}),
    (f,e)=>f.s.JournalEntry.update(e.reversal.id,{reversal_of:f.eastDelivery.invoice.id}),
    (f,e)=>f.s.SalesOrder.update(f.eastDelivery.order.id,{posted_sale_edit:{...e.marker,journal_id:e.previous.id}}),
    (f,e)=>f.s.AuditLog.update(e.audit.id,{result:{...e.audit.result,reversal_journal_id:e.current.id}}),
    async(f,e)=>{
      const posted_sale_edit={...e.marker,stock_layers:e.marker.stock_layers.map(layer=>({...layer,total_value:layer.total_value+1}))};
      await f.s.Invoice.update(f.eastDelivery.invoice.id,{posted_sale_edit});
      await f.s.SalesOrder.update(f.eastDelivery.order.id,{posted_sale_edit});
    },
  ]){
    const f=await setup(),edit=await correctedCashSale(f);
    await damage(f,edit);
    const before=await snapshot(f.s);
    assert.equal(available(await f.workspace('location:'+f.shop.id),'product-a'),0);
    await assert.rejects(f.post());
    assert.deepEqual(await snapshot(f.s),before);
  }
});

test('a balanced sale-edit journal that credits the wrong cash account does not reverse the original entries',async()=>{
  const f=await setup();
  await correctedCashSale(f,{cashReversalAccount:'bank-gl'});
  const before=await snapshot(f.s);
  assert.equal(available(await f.workspace('location:'+f.shop.id),'product-a'),0);
  await assert.rejects(f.post());
  assert.deepEqual(await snapshot(f.s),before);
});

test('the same unit cannot be returned again after a prior shelf exchange collected it',async()=>{
  const f=await setup(),r=await f.s.SpoilageRecord.create({customer_id:'customer-a',location_id:f.shop.id,record_type:'field_expired_return',
    reported_date:date,product_id:'product-a',quantity:5,collection_warehouse_id:'returns',status:'written_off'});
  await f.s.StockMovement.create({document_type:'SpoilageRecord',document_id:r.id,product_id:'product-a',movement_type:'customer_return',
    status:'approved',quantity:5,destination_warehouse_id:'returns',movement_date:date,unit:'ea'});
  const workspace=await f.workspace('location:'+f.shop.id);
  assert.equal(available(workspace,'product-a'),2);
  const before=await snapshot(f.s);
  await assert.rejects(f.post());assert.deepEqual(await snapshot(f.s),before);
});

test('missing, unreconciled or reversed original sale cost cannot be replaced with the current item cost, selling price or another outlet’s journal',async()=>{
  for(const damage of [
    f=>f.s.StockMovement.deleteMany({document_id:f.eastDelivery.order.id,product_id:'product-a'}),
    async f=>{const [issue]=await f.s.StockMovement.filter({document_id:f.eastDelivery.order.id,product_id:'product-a'});await f.s.StockMovement.update(issue.id,{quantity:issue.quantity-1});},
    f=>f.s.JournalEntry.update(f.eastDelivery.journal.id,{status:'reversed',reversed_by_journal:'reversal'}),
    async f=>{const line=(await f.s.InvoiceLine.filter({invoice_id:f.eastDelivery.invoice.id,product_id:'product-a'}))[0];await f.s.InvoiceLine.update(line.id,{cogs_total:400});},
    f=>f.s.Product.update(f.cup.id,{current_cost:999,standard_cost:999}),
  ]){
    const f=await setup();await damage(f);const before=await snapshot(f.s);
    await assert.rejects(f.post());assert.deepEqual(await snapshot(f.s),before);
  }
});

test('point, product, mapping, counts, destination and user authority are checked before stock is posted',async()=>{
  const cases=[
    f=>({...f.body,locationId:f.west.id,customerId:'missing-customer'}),
    f=>({...f.body,lines:[{product_id:'product-a',quantity:8,recovered:[]}]}),
    f=>({...f.body,lines:[{product_id:f.sticker.id,quantity:1,recovered:[]}]}),
    f=>({...f.body,lines:[{product_id:'product-a',quantity:1,recovered:[{product_id:f.sticker.id,quantity:1}]}]}),
    f=>({...f.body,lines:[{product_id:'product-a',quantity:1,recovered:[{product_id:f.cup.id,quantity:2}]}]}),
    f=>({...f.body,lines:[{product_id:'product-a',quantity:1,recovered:[{product_id:f.cup.id,quantity:0.5}]}]}),
    f=>({...f.body,warehouseId:'van-stock'}),
    f=>({...f.body,usableConfirmed:false}),
    async f=>{await f.s.Employee.update('cashier',{role:'commercial',assigned_role:'commercial',access_template:'commercial',allowed_modules:['sales']});return f.body;},
    async f=>{await f.s.Employee.update('cashier',{status:'inactive'});return f.body;},
    async f=>{f.client.auth.assertModule=()=>{throw Error('Accounting disabled');};return f.body;},
  ];
  for(const change of cases){
    const f=await setup(),body=await change(f),before=await snapshot(f.s);
    await assert.rejects(f.post(body));assert.deepEqual(await snapshot(f.s),before);
  }
});

test('a late failure at the HTTP transaction boundary rolls back recovery, outlet documents, journals and numbering together',async()=>{
  const db=new PGlite();try {
    const f=await setup(db),route=await functionRoute();globalThis.__cashierClient=f.client;
    globalThis.__cashierTransaction=async fn=>{await db.exec('BEGIN');try{const result=await fn();await db.exec('COMMIT');return result;}catch(e){await db.exec('ROLLBACK');throw e;}};
    const load=async()=>(await db.query('SELECT * FROM fixture_entity ORDER BY entity,id')).rows;
    const call=()=>route(request(f.body),{params:Promise.resolve({name:'fieldOps'})});
    await f.s.AccountingPeriod.update('period',{status:'closed'});const closed=await load(),blocked=await call();
    assert.equal(blocked.status,400);assert.match((await blocked.json()).error,/closed|locked/i);assert.deepEqual(await load(),closed);
    await f.s.AccountingPeriod.update('period',{status:'open'});
    const create=f.s.AuditLog.create;let reachedAfterJournal=false;
    f.s.AuditLog.create=async value=>{if(value.action==='record_outlet_expiry_receipt'){
      assert.equal((await f.s.StockMovement.filter({movement_type:'packaging_recovery_receipt'})).length,1);
      assert.equal((await f.s.JournalLine.filter({journal_id:value.outlet_expiry_proof.record.journal_id})).length,3);
      reachedAfterJournal=true;throw Error('Simulated receipt audit failure');
    }return create(value);};
    const before=await load(),failure=await call();assert.equal(failure.status,400);
    assert.match((await failure.json()).error,/Simulated receipt audit failure/);assert.equal(reachedAfterJournal,true);assert.deepEqual(await load(),before);
    f.s.AuditLog.create=create;
    const success=await call(),saved=await success.json();assert.equal(success.status,200,JSON.stringify(saved));
    const committed=await load(),retry=await call();assert.equal(retry.status,200);assert.equal((await retry.json()).reused,true);
    assert.deepEqual(await load(),committed);
  }finally{delete globalThis.__cashierClient;delete globalThis.__cashierTransaction;await db.close();}
});
