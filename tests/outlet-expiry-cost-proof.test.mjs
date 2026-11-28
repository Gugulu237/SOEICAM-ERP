import test from 'node:test';
import assert from 'node:assert/strict';
import {loadOutletExpiryCostLayers} from '../src/server/domain/outlet-expiry-cost-proof.js';
import {date, fixture} from './helpers/cashier.mjs';

async function source(type='SalesOrder',values=[300,150], debits=[300,150]){
 const {entities:s}=await fixture(), order=type==='SalesOrder';
 const account=await s.Account.create({account_type:'cogs',normal_balance:'debit',is_active:true,is_posting:true});
 const doc=await s[type].create({status:order?'invoiced':'approved_posted',stock_moved_at:date,transaction_date:date,
   stock_warehouse_id:'fg',cost_of_goods:values.reduce((a,b)=>a+b,0)});
 const invoice=order?await s.Invoice.create({sales_order_id:doc.id,status:'posted',invoice_date:date}):null;
 const gl=await s.JournalEntry.create({status:'posted',source_module:order?'sales':'field_sales',source_document_type:order?'Invoice':type,
   source_document_id:invoice?.id||doc.id,entry_date:date,total_debit:values.reduce((a,b)=>a+b,0),total_credit:values.reduce((a,b)=>a+b,0)});
 await s[type].update(doc.id,{journal_id:gl.id,...invoice&&{invoice_id:invoice.id}});
 if(invoice)await s.Invoice.update(invoice.id,{journal_id:gl.id});
 for(const [i,n] of debits.entries())await s.JournalLine.create({journal_id:gl.id,account_id:i?account.id:'cogs',description:'Cost of goods sold',debit:n,credit:0});
 await s.JournalLine.create({journal_id:gl.id,account_id:'inventory',description:'Inventory released',credit:gl.total_credit,debit:0});
 const lines=[],moves=[];
 for(const [i,value] of values.entries()){
  const product_id='yola-'+i, lot_number='LOT-'+i;
  await s[order?'InvoiceLine':'FieldSaleLine'].create({product_id,quantity:2,...order?{invoice_id:invoice.id,cogs_total:value}:{field_sale_id:doc.id,line_cost:value}});
  moves.push(await s.StockMovement.create({product_id,quantity:2,total_value:value,source_warehouse_id:'fg',movement_type:order?'customer_delivery':'field_delivery',
    movement_date:date,document_type:type,document_id:doc.id,status:'approved',lot_number}));
  lines.push({product_id,lot_number,quantity:2});
 }
 return {s,account,doc,gl,moves,load:()=>loadOutletExpiryCostLayers(s,[{document_type:type,document_id:doc.id,date,lines}])};
}
for(const type of ['SalesOrder','FieldSale'])test(type+': confirmed GL subtotals trace the original lots even with different COGS accounts',async()=>{
 const f=await source(type), rows=await f.load();
 assert.equal(rows.get('yola-0')[0].cogs_account_id,'cogs');
 assert.equal(rows.get('yola-1')[0].cogs_account_id,f.account.id);
 assert.equal(rows.get('yola-1')[0].total_value,150);
 assert.equal(rows.get('yola-0')[0].movement_id,f.moves[0].id);
 await f.s.JournalEntry.update(f.gl.id,{reversed_by_journal:'reversal'});assert.ok(!(await f.load()).get('yola-0')[0].cogs_account_id);
});
test('ambiguous per-SKU GL allocation cannot be invented, even if the journal balances',async()=>{
 const f=await source('SalesOrder',[300,300],[300,300]);for(const layers of (await f.load()).values())assert.ok(!layers[0].cogs_account_id);
});
test('a historic rounding correction prevents reusing the original unadjusted issue',async()=>{
 const f=await source();await f.s.StockMovement.create({document_type:'DegustationRoundingCorrection',product_id:'yola-0',status:'approved',rounding_issue_ids:[f.moves[0].id]});
 const layers=await f.load();assert.ok(!layers.get('yola-0')[0].cogs_account_id);assert.equal(layers.get('yola-1')[0].cogs_account_id,f.account.id);
});
