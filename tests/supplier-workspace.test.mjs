import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {fixture,functionRoute,request,user,date} from './helpers/cashier.mjs';
import {supplierAction} from '../src/server/domain/supplier-workspace.js';
import {purchaseWorkspace} from '../src/server/domain/purchase-workspace.js';
import {cashierAction} from '../src/server/domain/cashier-workspace.js';
import {postJournal} from '../src/server/domain/field-ops.js';
import {supplierPayableMismatches} from '../src/server/domain/supplier-payables.js';
import {accountingIntegrity} from '../src/server/domain/accounting-integrity.js';
import {purchaseOrderHtml,purchaseOrderEmail,supplierBillHtml} from '../src/lib/supplier-documents.js';
import {purchaseQuoteAmounts,purchaseReceiptAmounts} from '../src/lib/purchase-vat.js';
import {STANDARD_VAT_RATE} from '../src/lib/sale-vat.js';
import {prepareProductDefinition} from '../src/server/domain/product-definition.js';

async function setup(db){
  const f=await fixture(db),s=f.entities;
  await s.Employee.update('cashier',{role:'admin'});
  const inv=await s.Account.create({name:'Materials',account_number:'1310',account_type:'asset',normal_balance:'debit',is_active:true,is_posting:true,balance:0});
  await s.PostingRule.create({rule_key:'supplier_payable',is_active:true,account_id:'payable',account_number:'4010',account_name:'Payable'});
  const prepayment=await s.Account.create({name:'Supplier prepayments',account_number:'4090',account_type:'asset',normal_balance:'debit',is_active:true,is_posting:true,balance:0});
  await s.PostingRule.create({rule_key:'supplier_prepayment',is_active:true,account_id:prepayment.id});
  await s.PostingRule.create({rule_key:'raw_material_inventory',is_active:true,account_id:inv.id,account_number:'1310',account_name:'Materials'});
  const product=await s.Product.create({name:'Milk powder',sku:'MILK',inventory_type:'raw_material',unit_of_measure:'kg',purchase_price:100,inventory_account_id:inv.id,is_active:true,batch_tracking:true,expiry_tracking:true,current_cost:100});
  const warehouse=await s.Warehouse.create({name:'Raw materials',warehouse_type:'raw_material',is_active:true});
  await s.Supplier.update('supplier',{is_active:true,payment_terms_days:30,supplier_items:[{product_id:product.id,unit:'kg',unit_price:100}]});
  const body={action:'saveSupplierOrder',requestKey:crypto.randomUUID(),status:'confirmed',order:{supplier_id:'supplier',order_date:date,warehouse_id:warehouse.id,payment_terms:'credit',lines:[{product_id:product.id,quantity:10,unit_price:100,tax_rate:10}]}};
  const run=body=>supplierAction(f.client,user,body);
  return {...f,run,product,warehouse,body,inv,prepayment};
}
async function approved(f){return (await f.run(f.body)).order;}
const receipt=(f,order,quantity=4)=>({action:'receiveSupplierOrder',orderId:order.id,date,warehouseId:f.warehouse.id,memo:'Supplier delivery count checked',requestKey:crypto.randomUUID(),lines:[{po_line_id:f.rows.PurchaseOrderLine[0]?.id,quantity,lot_number:'MILK-100',expiry_date:'2029-12-31'}]});
async function inclusiveOrder(f,{quantity=10,unit_price=119.25,tax_rate=STANDARD_VAT_RATE}={}){
  return (await f.run({...f.body,requestKey:crypto.randomUUID(),order:{...f.body.order,price_includes_vat:true,lines:[{product_id:f.product.id,quantity,unit_price,tax_rate}]}})).order;
}

test('quantity-only partial receipts never borrow an earlier lot and post stock and supplier amounts once',async()=>{
  const f=await setup(),s=f.entities,order=await approved(f),earlier=receipt(f,order,4);
  await f.run(earlier);
  const more=receipt(f,order,6);
  const request={...more,lines:[{po_line_id:more.lines[0].po_line_id,quantity:6}]};
  await f.run(request);
  assert.equal((await f.run(request)).reused,true);
  const lines=await s.GoodsReceiptLine.list(),balances=(await s.StockBalance.list()).filter(row=>row.product_id===f.product.id);
  assert.equal(lines.length,2);
  assert.equal(lines.find(row=>row.received_quantity===4).expiry_date,earlier.lines[0].expiry_date);
  const unidentified=lines.find(row=>row.received_quantity===6);
  assert.ok(!unidentified.lot_number && !unidentified.expiry_date);
  assert.equal(balances.find(row=>!row.lot_number && !row.expiry_date).quantity,6);
  assert.equal(balances.find(row=>row.lot_number==='MILK-100').quantity,4);
  assert.equal((await s.Bill.list()).length,2);
  assert.equal((await s.JournalEntry.list()).length,2);
  assert.equal((await s.StockMovement.list()).filter(row=>row.movement_type==='purchase_receipt').length,2);
  assert.equal((await s.Account.get('payable')).balance,1100);
});

test('finished goods receipts retain only a verified lot already linked to the purchase order line',async()=>{
  const f=await setup(),s=f.entities;
  await s.Product.update(f.product.id,{inventory_type:'assembly',is_purchasable:true,shelf_life_days:30});
  await s.Warehouse.update(f.warehouse.id,{warehouse_type:'cold_room'});
  const order=await approved(f),body=receipt(f,order,2),line={po_line_id:body.lines[0].po_line_id,quantity:2};
  const batch=await s.ProductionOrder.create({batch_number:'YL-2407',status:'released',expiry_date:'2099-07-31'});
  await s.StockMovement.create({product_id:f.product.id,lot_number:batch.batch_number,document_type:'AssemblyBuild',document_id:'posted-build',production_order_id:batch.id,movement_type:'production_output',status:'approved'});
  await f.run({...body,lines:[line]});
  await s.PurchaseOrderLine.update(line.po_line_id,{lot_number:batch.batch_number});
  await f.run({...body,requestKey:crypto.randomUUID(),lines:[line]});
  const receipts=await s.GoodsReceiptLine.list();
  assert.ok(receipts.some(row=>!row.lot_number && !row.expiry_date));
  assert.equal(receipts.find(row=>row.lot_number===batch.batch_number).expiry_date,batch.expiry_date);
  await s.PurchaseOrderLine.update(line.po_line_id,{lot_number:'V-OTHER'});
  const other=await s.GoodsReceipt.create({supplier_id:'another-supplier',status:'confirmed'});
  await s.StockMovement.create({product_id:f.product.id,lot_number:'V-OTHER',document_type:'GoodsReceipt',document_id:other.id,movement_type:'purchase_receipt',expiry_date:'2099-09-24',status:'approved'});
  await f.run({...body,requestKey:crypto.randomUUID(),lines:[line]});
  assert.equal((await s.GoodsReceiptLine.list()).filter(row=>!row.lot_number && !row.expiry_date).length,2);
});

test('packaging with legacy lot and expiry flags receives without either field',async()=>{
  const f=await setup(),s=f.entities;
  await s.Product.update(f.product.id,{inventory_type:'packaging',batch_tracking:true,lot_tracking:true,expiry_tracking:true});
  const order=await approved(f),body=receipt(f,order,2),line={po_line_id:body.lines[0].po_line_id,quantity:2};
  await f.run({...body,lines:[line]});
  const [received]=await s.GoodsReceiptLine.list();
  assert.equal(received.received_quantity,2);
  assert.ok(!received.lot_number && !received.expiry_date);
});

test('inclusive purchase quotes preserve TTC through partial receipts and keep pending supplier VAT separate',async()=>{
  const f=await setup(),s=f.entities,order=await inclusiveOrder(f);
  assert.deepEqual([order.subtotal,order.tax_total,order.total],[1000,192.5,1192.5]);
  assert.match(purchaseOrderHtml(order,await s.PurchaseOrderLine.list()),/Unit price incl\. VAT/);
  const {receipt:gr,bill}=await f.run(receipt(f,order));
  assert.deepEqual([gr.purchase_vat_treatment,gr.quoted_vat_total,gr.total],['unverified',77,477]);
  assert.deepEqual([bill.purchase_vat_treatment,bill.tax_total,bill.subtotal,bill.balance],['unverified',undefined,undefined,477]);
  const view=await purchaseWorkspace(f.client,user,{section:'bills'});
  assert.equal(view.bills[0].purchase_vat_treatment,'unverified');
  assert.match(supplierBillHtml(bill,key=>key,'en'),/Invoice VAT pending verification/);
  assert.doesNotMatch(supplierBillHtml(bill,key=>key,'en'),/Net before VAT/);
  const next=await f.run({...receipt(f,order,6),supplierInvoiceVat:{treatment:'none'}});
  assert.deepEqual([next.bill.subtotal,next.bill.tax_total,next.bill.total],[715.5,0,715.5]);
  assert.equal((await s.Account.get('payable')).balance,1192.5);
  assert.equal((await s.StockBalance.list()).find(row=>row.product_id===f.product.id).total_value,1192.5);
  assert.equal((await s.JournalEntry.list()).length,2);
  assert.equal((await s.JournalLine.list()).length,4);
});

test('documented supplier VAT validates and records the actual breakdown without changing ledger value',async()=>{
  const f=await setup(),s=f.entities,order=await inclusiveOrder(f),body=receipt(f,order);
  const evidence={treatment:'documented',reference:' INV-777 ',taxAmount:76.98,confirmed:true};
  await assert.rejects(f.run({...body,supplierInvoiceVat:{...evidence,confirmed:false}}),/confirm its VAT evidence/);
  await assert.rejects(f.run({...body,supplierInvoiceVat:{...evidence,taxAmount:100}}),/within the standard VAT/);
  assert.equal((await s.GoodsReceipt.list()).length,0);
  const {bill}=await f.run({...body,supplierInvoiceVat:evidence});
  assert.deepEqual([bill.subtotal,bill.tax_total,bill.total,bill.supplier_invoice_reference],[400.02,76.98,477,'INV-777']);
  const html=supplierBillHtml({...bill,supplier_invoice_reference:'<INV-777>'},key=>key,'en');
  assert.match(html,/&lt;INV-777&gt;/);
  assert.match(html,/76[.,]98 FCFA/);
  assert.equal((await s.JournalLine.list()).find(line=>line.account_id===f.inv.id).debit,477);
  assert.equal((await s.JournalLine.list()).find(line=>line.account_id==='payable').credit,477);
  assert.equal((await s.StockMovement.list())[0].total_value,477);
  await assert.rejects(f.run({...receipt(f,order,6),supplierInvoiceVat:{...evidence,reference:'inv -777',taxAmount:115.5}}),/already has VAT recorded/);
  assert.equal((await s.Bill.list()).length,1);
});

test('pending bill VAT can be completed once after partial payment without reposting',async()=>{
  const f=await setup(),s=f.entities,order=await inclusiveOrder(f),{bill}=await f.run(receipt(f,order));
  await cashierAction(f.client,user,{action:'recordPurchasePayment',billId:bill.id,accountId:'till',amount:200,date,reference:'Supplier payment',requestKey:crypto.randomUUID()});
  const evidence={action:'recordSupplierBillVat',billId:bill.id,requestKey:crypto.randomUUID(),supplierInvoiceVat:{treatment:'documented',reference:'INV-LATER',taxAmount:77,confirmed:true}};
  const {bill:saved}=await f.run(evidence);
  assert.deepEqual([saved.subtotal,saved.tax_total,saved.total,saved.balance,saved.amount_paid],[400,77,477,277,200]);
  assert.equal((await f.run(evidence)).reused,true);
  await assert.rejects(f.run({...evidence,supplierInvoiceVat:{...evidence.supplierInvoiceVat,taxAmount:76}}),/already been recorded/);
  await assert.rejects(f.run({...evidence,requestKey:crypto.randomUUID()}),/awaiting invoice VAT/);
  const original=await s.GoodsReceipt.get(bill.receipt_id);
  assert.equal(original.supplier_invoice_reference,'INV-LATER');
  assert.equal((await s.JournalEntry.list()).length,2);
  assert.equal((await s.PaymentAllocation.list()).length,1);
  assert.equal((await s.Supplier.get('supplier')).balance,277);
  await s.Employee.update('cashier',{role:'cashier'});
  await assert.rejects(f.run(evidence),{status:403});
});

test('fractional inclusive receipts split cumulative quote cents without changing the approved total',()=>{
  const line={unit_price:1.23,tax_rate:STANDARD_VAT_RATE,received_quantity:0};
  const parts=[0.014,0.019,0.018].map(qty=>{
    const amounts=purchaseReceiptAmounts(line,qty,true);
    line.received_quantity+=qty;
    return amounts;
  });
  const approved=purchaseQuoteAmounts(line.received_quantity,line.unit_price,line.tax_rate,true);
  assert.equal(parts.reduce((sum,row)=>sum+Math.round(row.total*100),0),Math.round(approved.total*100));
  assert.equal(parts.reduce((sum,row)=>sum+Math.round(row.tax*100),0),Math.round(approved.tax*100));
});

test('supplier catalogue supports multiple suppliers without changing item costs; archive preserves history',async()=>{
  const f=await setup(),s=f.entities;
  const body={action:'saveSupplier',requestKey:crypto.randomUUID(),supplier:{name:'Vendor A',email:'vendor@example.com',payment_terms_days:14,supplier_items:[{product_id:f.product.id,unit_price:90,supplier_code:'M-01'}]}};
  const {supplier}=await f.run(body),retry=await f.run(body);
  assert.equal(supplier.id,retry.supplier.id);assert.equal(retry.reused,true);
  await assert.rejects(f.run({...body,supplier:{...body.supplier,name:'Changed'}}),/already saved/);
  await f.run({...body,requestKey:crypto.randomUUID(),supplier:{...body.supplier,name:'Vendor B'}});
  assert.equal((await s.Product.get(f.product.id)).current_cost,100);
  await f.run({...body,supplierId:supplier.id,supplier:{...body.supplier,is_active:false}});
  const view=await f.run({action:'supplierWorkspace',supplierId:supplier.id});
  assert.equal(view.supplier.is_active,false);assert.equal(view.supplier.supplier_items[0].unit,'kg');assert.equal(view.accounts.length,3);assert.equal(view.permissions.pay,true);
  await s.Employee.update('cashier',{role:'driver'});
  await assert.rejects(f.run({action:'supplierWorkspace'}),/reserved for administrators/);
  await assert.rejects(f.run(body),/reserved for administrators/);
});

test('orders are single-supplier, server totalled and immediately ready to receive',async()=>{
  const f=await setup(),s=f.entities;
  const first=await f.run(f.body),retry=await f.run(f.body);
  assert.equal(first.order.id,retry.order.id);assert.equal(first.order.total,1100);assert.equal(first.order.tax_total,100);assert.equal((await s.PurchaseOrderLine.list()).length,1);
  await assert.rejects(f.run({...f.body,order:{...f.body.order,notes:'Changed'}}),/already saved/);
  assert.equal(first.order.status,'approved');assert.equal(first.order.purchase_confirmed_by,user.id);
  assert.equal(first.order.approved_by,undefined);
  await assert.rejects(f.run({...f.body,orderId:first.order.id}),/Only a draft/);
  assert.equal((await s.GoodsReceipt.list()).length,0);
});

test('an explicitly purchasable finished product posts to finished inventory and preserves approved receipt eligibility',async()=>{
  const f=await setup(),s=f.entities;
  const product=await s.Product.get('product-a');
  const changes=await prepareProductDefinition(s,{is_purchasable:true},product);
  await s.Product.update(product.id,changes);
  await s.Supplier.update('supplier',{supplier_items:[{product_id:product.id,unit:'ea',unit_price:500}]});
  const warehouse=await s.Warehouse.create({name:'Central stock',warehouse_type:'general',central_inventory_pool:true,is_active:true});
  const view=await purchaseWorkspace(f.client,user,{compose:true,supplierId:'supplier'});
  assert.equal(view.products.find(item=>item.id===product.id).is_purchasable,true);
  assert.equal(view.warehouses.find(location=>location.id===warehouse.id).central_inventory_pool,true);

  const body={...f.body,order:{...f.body.order,warehouse_id:warehouse.id,lines:[{product_id:product.id,quantity:2,unit_price:500}]}};
  await assert.rejects(f.run({...body,order:{...body.order,warehouse_id:f.warehouse.id}}),/Cold Room/);
  const {order}=await f.run(body);
  const [line]=await s.PurchaseOrderLine.filter({po_id:order.id});
  await s.Product.update(product.id,{is_purchasable:false});
  await s.Supplier.update('supplier',{supplier_items:[]});
  assert.equal((await purchaseWorkspace(f.client,user,{compose:true,supplierId:'supplier'})).products.some(item=>item.id===product.id),false);
  assert.equal((await purchaseWorkspace(f.client,user,{orderId:order.id})).products.some(item=>item.id===product.id),true);
  const result=await f.run({action:'receiveSupplierOrder',orderId:order.id,requestKey:crypto.randomUUID(),date,warehouseId:warehouse.id,lines:[{po_line_id:line.id,quantity:2}]});
  assert.equal(result.bill.total,1000);
  const [movement]=await s.StockMovement.filter({product_id:product.id});
  assert.deepEqual([movement.destination_warehouse_id,movement.quantity,movement.total_value],[warehouse.id,2,1000]);
  const postings=await s.JournalLine.list();
  assert.equal(postings.find(entry=>entry.account_id==='inventory').debit,1000);
  assert.equal(postings.find(entry=>entry.account_id==='payable').credit,1000);
  assert.equal(postings.some(entry=>entry.account_id===f.inv.id),false);
});

test('partial receipts create exactly one inventory/AP journal and bill, require an explanation for overreceipt, and finish cumulatively',async()=>{
  const f=await setup(),s=f.entities,order=await approved(f),body=receipt(f,order);
  assert.equal((await s.Account.get('payable')).balance,0);
  assert.equal((await s.TreasuryTransaction.list()).length,0);
  const first=await f.run(body),retry=await f.run(body);
  assert.equal(first.receipt.id,retry.receipt.id);assert.equal(first.bill.total,440);assert.equal(first.bill.balance,440);
  const due=new Date(date+'T12:00:00Z');due.setUTCDate(due.getUTCDate()+30);
  assert.equal(first.bill.due_date,due.toISOString().slice(0,10));
  const detail=await purchaseWorkspace(f.client,user,{orderId:order.id});
  assert.deepEqual(detail.orderBills.map(bill=>[bill.id,bill.balance]),[[first.bill.id,440]]);
  assert.deepEqual(detail.orderPayments,[]);
  assert.equal((await s.TreasuryTransaction.list()).length,0);
  assert.equal((await s.GoodsReceipt.list()).length,1);assert.equal((await s.Bill.list()).length,1);assert.equal((await s.JournalEntry.list()).length,1);
  const journalLines=await s.JournalLine.list();assert.equal(journalLines.find(l=>l.account_id===f.inv.id).debit,440);assert.equal(journalLines.find(l=>l.account_id==='payable').credit,440);
  const lot=(await s.StockBalance.list()).find(b=>b.product_id===f.product.id);
  assert.equal(lot.quantity,4);assert.equal(lot.total_value,440);assert.equal(lot.expiry_date,'2029-12-31');assert.equal(lot.warehouse_name,'Raw materials');
  assert.equal((await s.PurchaseOrder.get(order.id)).status,'partially_received');
  await assert.rejects(f.run({...body,lines:[{...body.lines[0],quantity:5}]}),/already recorded/);
  await assert.rejects(f.run({...body,requestKey:crypto.randomUUID(),memo:'',lines:[{...body.lines[0],quantity:7}]}),/Explain the difference/);
  const linked=await f.run({action:'registerSupplierBill',orderId:order.id});assert.equal(linked.bills[0].id,first.bill.id);assert.equal((await s.JournalEntry.list()).length,1);
  await f.run({...body,requestKey:crypto.randomUUID(),lines:[{...body.lines[0],quantity:6}]});
  assert.equal((await s.PurchaseOrder.get(order.id)).status,'received');assert.equal((await s.Supplier.get('supplier')).balance,1100);
  assert.equal((await s.StockBalance.list()).find(b=>b.product_id===f.product.id).quantity,10);
  const view=await f.run({action:'supplierWorkspace',supplierId:'supplier'});assert.equal(view.supplier.unpaid_bills,1100);assert.equal(view.receipts.length,2);
});

test('accountant records a supplier shortage, a zero delivery and an overdelivery against a GM order',async()=>{
  const f=await setup(),s=f.entities,order=await approved(f);
  await s.PurchaseOrder.update(order.id,{requested_by_id:'general-manager'});
  await s.Employee.update('cashier',{role:'warehouse_manager',assigned_role:'warehouse_manager',status:'active',full_name:'Receiving Accountant'});
  const [line]=await s.PurchaseOrderLine.filter({po_id:order.id});
  const body=(quantity,expected_remaining,memo)=>({...receipt(f,order),memo,lines:[{po_line_id:line.id,quantity,expected_remaining}]});
  await assert.rejects(f.run(body(3,10,'  ')),/Explain the difference/);
  const zero=await f.run(body(0,10,'Supplier truck arrived without the milk'));
  assert.equal(zero.receipt.status,'not_received');assert.equal((await s.Bill.list()).length,0);assert.equal((await s.JournalEntry.list()).length,0);
  const first=await f.run(body(4,10,'Six bags are backordered'));
  assert.equal(first.receipt.received_by_name,'Receiving Accountant');assert.equal(first.bill,undefined);
  await assert.rejects(f.run(body(7,10,'Extra bag supplied')),/order changed/);
  await assert.rejects(f.run(body(7,6,'')),/Explain the difference/);
  const more=body(7,6,'One extra bag accepted at the PO price'),last=await f.run(more);
  assert.equal((await f.run(more)).reused,true);
  const details=await purchaseWorkspace(f.client,user,{orderId:order.id});
  assert.equal(details.order.total,order.total);assert.equal(details.order.status,'received');
  assert.deepEqual([details.orderLines[0].quantity,details.orderLines[0].received_quantity],[10,11]);
  const row=details.receipts.find(r=>r.id===last.receipt.id);
  assert.deepEqual([row.receipt_counts[0].expected,row.receipt_counts[0].received,row.receipt_memo],[6,7,more.memo]);
  assert.equal((await s.StockMovement.list()).filter(m=>m.product_id===f.product.id).reduce((sum,m)=>sum+m.quantity,0),11);
  const bills=await s.Bill.filter({po_id:order.id});
  assert.equal(bills.reduce((sum,b)=>sum+b.total,0),1210);
  await s.Employee.update('cashier',{role:'admin',assigned_role:'admin'});
  for(const bill of bills)await cashierAction(f.client,user,{action:'recordPurchasePayment',billId:bill.id,accountId:'till',amount:bill.total,date,reference:'Supplier settlement',requestKey:crypto.randomUUID()});
  assert.equal((await s.Supplier.get('supplier')).balance,0);
});

test('admins can pay a received purchase bill once and staff cannot post it',async()=>{
  const f=await setup(),s=f.entities,order=await approved(f),{bill}=await f.run(receipt(f,order));
  const body={action:'recordPurchasePayment',billId:bill.id,accountId:'till',amount:200,date,reference:'Vendor transfer',requestKey:crypto.randomUUID()};
  await s.Employee.update('cashier',{role:'cashier'});
  await assert.rejects(cashierAction(f.client,user,body),{status:403});
  assert.equal((await s.Bill.get(bill.id)).balance,440);
  await s.Employee.update('cashier',{role:'admin'});
  await s.Bill.update(bill.id,{amount_paid:1});
  await assert.rejects(cashierAction(f.client,user,body),/Reconcile the bill total/);
  await s.Bill.update(bill.id,{amount_paid:0});
  const {payment}=await cashierAction(f.client,user,body);
  assert.equal(payment.status,'posted');assert.equal(payment.approved_by,undefined);
  assert.equal((await cashierAction(f.client,user,body)).reused,true);
  assert.equal((await s.Bill.get(bill.id)).balance,240);assert.equal((await s.Bill.get(bill.id)).amount_paid,200);assert.equal((await s.Supplier.get('supplier')).balance,240);
  assert.equal((await s.PaymentAllocation.list()).length,1);assert.equal((await s.TreasuryAccount.get('till')).balance,99800);
  assert.equal((await s.JournalEntry.list()).length,2);
});

test('cash purchase payments apply to received bills without moving cash twice',async()=>{
  const f=await setup(),s=f.entities;
  const {order}=await f.run({...f.body,order:{...f.body.order,payment_terms:'cash'}});
  const before=await purchaseWorkspace(f.client,user,{orderId:order.id});
  assert.equal(before.order.payment_terms,'cash');
  assert.ok(before.accounts.some(account=>account.id==='till'));
  assert.deepEqual(before.orderBills,[]);
  const {payment}=await cashierAction(f.client,user,{action:'recordPurchasePayment',orderId:order.id,accountId:'till',amount:300,date,reference:'Advance',requestKey:crypto.randomUUID()});
  assert.equal((await s.Account.get(f.prepayment.id)).balance,300);assert.equal((await s.Account.get('payable')).balance,0);
  const {bill}=await f.run(receipt(f,order));
  assert.equal(bill.due_date,date);
  assert.equal(bill.balance,140);assert.equal(bill.amount_paid,300);assert.equal((await s.Supplier.get('supplier')).balance,140);
  const after=await purchaseWorkspace(f.client,user,{orderId:order.id});
  assert.deepEqual(after.orderPayments.map(p=>[p.id,p.status,p.amount]),[[payment.id,'posted',300]]);
  assert.equal(after.orderBills[0].balance,140);
  assert.equal((await s.JournalEntry.list()).length,3);assert.equal((await s.TreasuryAccount.get('till')).balance,99700);
  assert.equal((await s.Account.get(f.prepayment.id)).balance,0);assert.equal((await s.Account.get('payable')).balance,140);
  await f.run({action:'registerSupplierBill',orderId:order.id});assert.equal((await s.JournalEntry.list()).length,3);assert.equal((await s.PaymentAllocation.list()).length,1);
});

test('partial supplier payments clear each bill original AP account even when the posting rule changes',async()=>{
  const f=await setup(),s=f.entities,order=await approved(f);
  const other=await s.Account.create({name:'Supplier Payables',account_number:'4000',account_type:'liability',normal_balance:'credit',is_active:true,is_posting:true,balance:0});
  const rule=(await s.PostingRule.filter({rule_key:'supplier_payable'}))[0];
  await s.PostingRule.update(rule.id,{account_id:other.id});
  const first=await f.run(receipt(f,order));assert.equal(first.bill.payable_account_id,other.id);
  await s.PostingRule.update(rule.id,{account_id:'payable'});
  const second=await f.run(receipt(f,order,6));assert.equal(second.bill.payable_account_id,'payable');
  for(const [bill,amount]of [[first.bill,200],[second.bill,660],[first.bill,240]]){
    const body={action:'recordPurchasePayment',billId:bill.id,accountId:'till',amount,date,reference:'Pay original liability',requestKey:crypto.randomUUID()};
    const {payment}=await cashierAction(f.client,user,body);await cashierAction(f.client,user,body);
    const saved=await s.Payment.get(payment.id),lines=await s.JournalLine.filter({journal_id:saved.journal_id});
    assert.equal(lines.find(l=>l.debit>0).account_id,bill.payable_account_id);
  }
  assert.equal((await s.Account.get(other.id)).balance,0);assert.equal((await s.Account.get('payable')).balance,0);
  assert.equal((await s.TreasuryAccount.get('till')).balance,98900);assert.equal((await s.Supplier.get('supplier')).balance,0);
  assert.equal((await s.PaymentAllocation.list()).length,3);assert.equal((await s.JournalEntry.list()).length,5);
});

test('receipt AP evidence is checked before cash moves and changed or reversed originals cannot be paid',async()=>{
  for(const change of ['header','party','account','reversed']){
    const f=await setup(),s=f.entities,order=await approved(f),{bill}=await f.run(receipt(f,order));
    const payment={action:'recordPurchasePayment',billId:bill.id,accountId:'till',amount:200,date,reference:'Vendor payment',requestKey:crypto.randomUUID()};
    if(change==='header')await s.JournalEntry.update(bill.journal_id,{total_credit:441});
    if(change==='reversed')await s.JournalEntry.update(bill.journal_id,{status:'reversed'});
    if(change==='account')await s.Bill.update(bill.id,{payable_account_id:f.prepayment.id});
    if(change==='party'){const line=(await s.JournalLine.filter({journal_id:bill.journal_id,account_id:'payable'}))[0];await s.JournalLine.update(line.id,{party_id:'different-supplier'});}
    await assert.rejects(cashierAction(f.client,user,payment),/Reconcile the original supplier/);
    assert.equal((await s.TreasuryAccount.get('till')).balance,100000);assert.equal((await s.TreasuryTransaction.list()).length,0);
    assert.equal((await s.Bill.get(bill.id)).balance,440);assert.equal((await s.PaymentAllocation.list()).length,0);
  }
});

test('one supplier advance clears the original asset across partial receipts and changed AP mappings exactly once',async()=>{
  const f=await setup(),s=f.entities,order=await approved(f);
  await cashierAction(f.client,user,{action:'recordPurchasePayment',orderId:order.id,accountId:'till',amount:800,date,reference:'Prepayment',requestKey:crypto.randomUUID()});
  const replacement=await s.Account.create({name:'New prepayments',account_number:'4091',account_type:'asset',normal_balance:'debit',is_active:true,balance:0});
  await s.PostingRule.update((await s.PostingRule.filter({rule_key:'supplier_prepayment'}))[0].id,{account_id:replacement.id});
  const body=receipt(f,order),first=await f.run(body);await f.run(body);
  assert.equal(first.bill.balance,0);assert.equal((await s.Account.get(f.prepayment.id)).balance,360);
  const ap=await s.Account.create({name:'Other supplier AP',account_number:'4000',account_type:'liability',normal_balance:'credit',is_active:true,balance:0});
  await s.PostingRule.update((await s.PostingRule.filter({rule_key:'supplier_payable'}))[0].id,{account_id:ap.id});
  const second=await f.run(receipt(f,order,6));await f.run({action:'registerSupplierBill',orderId:order.id});
  assert.equal(second.bill.balance,300);assert.equal((await s.Account.get(ap.id)).balance,300);assert.equal((await s.Account.get('payable')).balance,0);
  assert.equal((await s.Account.get(f.prepayment.id)).balance,0);assert.equal((await s.Account.get(replacement.id)).balance,0);
  assert.equal((await s.TreasuryAccount.get('till')).balance,99200);assert.equal((await s.PaymentAllocation.list()).length,2);assert.equal((await s.JournalEntry.list()).length,5);
  assert.equal((await f.run({action:'supplierWorkspace',supplierId:'supplier'})).supplier.ledger_balance,300);
});

test('a damaged advance source rolls back new receipt stock and accounting at the API transaction boundary',async()=>{
  const db=new PGlite();try{
    const f=await setup(db),s=f.entities,order=await approved(f);
    const {payment}=await cashierAction(f.client,user,{action:'recordPurchasePayment',orderId:order.id,accountId:'till',amount:300,date,reference:'Advance',requestKey:crypto.randomUUID()});
    await s.JournalEntry.update((await s.Payment.get(payment.id)).journal_id,{total_debit:301});
    const before=await s.StockBalance.list(),route=await functionRoute();globalThis.__cashierClient=f.client;
    globalThis.__cashierTransaction=async fn=>{await db.exec('BEGIN');try{const r=await fn();await db.exec('COMMIT');return r;}catch(e){await db.exec('ROLLBACK');throw e;}};
    const body=receipt(f,order);body.lines[0].po_line_id=(await s.PurchaseOrderLine.list())[0].id;
    const response=await route(request(body),{params:Promise.resolve({name:'fieldOps'})});assert.equal(response.status,400);assert.match((await response.json()).error,/Reconcile the original supplier/);
    assert.deepEqual(await s.StockBalance.list(),before);assert.equal((await s.GoodsReceipt.list()).length,0);assert.equal((await s.Bill.list()).length,0);assert.equal((await s.JournalEntry.list()).length,1);assert.equal((await s.PaymentAllocation.list()).length,0);
  }finally{delete globalThis.__cashierClient;delete globalThis.__cashierTransaction;await db.close();}
});

test('supplier payable diagnostic proposes only source-verified historical mismatches without changing records',async()=>{
  const f=await setup(),s=f.entities,order=await approved(f),{bill}=await f.run(receipt(f,order));
  const wrong=await s.Account.create({name:'Other AP',account_number:'4000',account_type:'liability',normal_balance:'credit',is_active:true,balance:0});
  const payment=await s.Payment.create({payment_number:'OLD-PAYMENT',payment_type:'supplier_payment',party_type:'supplier',party_id:bill.supplier_id,po_id:order.id,bill_id:bill.id,treasury_account_id:'till',amount:200,status:'posted'});
  const tx=await s.TreasuryTransaction.create({treasury_account_id:'till',source:'supplier_payment',source_document_id:payment.id,amount:200,transaction_date:date});
  const {journal}=await postJournal({entities:s},{entryDate:date,description:'Legacy payment to wrong AP',sourceModule:'cashier',sourceDocumentType:'TreasuryTransaction',sourceDocumentId:tx.id,userId:user.id,lines:[{account_id:wrong.id,debit:200,party_type:'supplier',party_id:bill.supplier_id},{account_id:'till-gl',credit:200}]});
  await s.TreasuryTransaction.update(tx.id,{journal_id:journal.id});await s.Payment.update(payment.id,{journal_id:journal.id});
  await s.PaymentAllocation.create({payment_id:payment.id,document_type:'bill',document_id:bill.id,party_type:'supplier',party_id:bill.supplier_id,amount:200});
  await s.Bill.update(bill.id,{amount_paid:200,balance:240,status:'partially_paid'});
  await s.Payment.create({payment_number:'ADVANCE',payment_type:'supplier_payment',party_type:'supplier',party_id:bill.supplier_id,po_id:order.id,amount:100,status:'posted'});
  const before=structuredClone(f.rows),result=await supplierPayableMismatches(s);
  assert.equal(result.mismatches.length,1);assert.equal(result.blocked.length,0);assert.equal(result.excluded_advances,1);
  const row=result.mismatches[0];assert.equal(row.payment_id,payment.id);assert.equal(row.payment_journal_id,journal.id);assert.equal(row.receipt_journal_id,bill.journal_id);assert.equal(row.original_payable.id,'payable');assert.equal(row.payment_payable.id,wrong.id);assert.equal(row.review_required,true);
  assert.deepEqual(row.proposed_lines,[{account_id:'payable',debit:200,credit:0},{account_id:wrong.id,debit:0,credit:200}]);
  const integrity=await accountingIntegrity(s,{user:{id:'gm',role:'admin'},role:'admin',employee:null});assert.equal(integrity.counts.supplier_payment_account_mismatch,1);assert.deepEqual(integrity.supplier_payable_mismatches,result);assert.deepEqual(f.rows,before);
  // A plausible account label or balanced source alone never permits a proposal.
  const allocation=(await s.PaymentAllocation.list())[0];await s.PaymentAllocation.update(allocation.id,{amount:201});
  assert.equal((await supplierPayableMismatches(s)).mismatches.length,0);assert.equal((await supplierPayableMismatches(s)).blocked.length,1);
  await s.PaymentAllocation.update(allocation.id,{amount:200});await s.JournalEntry.update(journal.id,{total_debit:201});
  assert.equal((await supplierPayableMismatches(s)).mismatches.length,0);assert.equal((await supplierPayableMismatches(s)).blocked.length,1);
});

test('late receiving failure rolls back inventory, bill, sequences and accounting at the real API transaction boundary',async()=>{
  const db=new PGlite();try{
    const f=await setup(db),s=f.entities,order=await approved(f),line=(await s.PurchaseOrderLine.list())[0];
    const body={...receipt(f,order),lines:[{po_line_id:line.id,quantity:4,lot_number:'MILK-100',expiry_date:'2029-12-31'}]};
    const route=await functionRoute(),original=s.AuditLog.create;
    s.AuditLog.create=async value=>{if(value.action==='goods_receipt')throw Error('Simulated late receipt failure');return original(value);};
    globalThis.__cashierClient=f.client;globalThis.__cashierTransaction=async fn=>{await db.exec('BEGIN');try{const result=await fn();await db.exec('COMMIT');return result;}catch(e){await db.exec('ROLLBACK');throw e;}};
    const settings=await s.CompanySettings.list();
    const failed=await route(request(body),{params:Promise.resolve({name:'fieldOps'})});assert.equal(failed.status,400);
    assert.equal((await s.GoodsReceipt.list()).length,0);assert.equal((await s.Bill.list()).length,0);assert.equal((await s.JournalEntry.list()).length,0);assert.equal((await s.StockMovement.list()).filter(m=>m.product_id===f.product.id).length,0);assert.deepEqual(await s.CompanySettings.list(),settings);
    s.AuditLog.create=original;
    const success=await route(request(body),{params:Promise.resolve({name:'fieldOps'})});assert.equal(success.status,200);assert.equal((await s.Bill.list()).length,1);
  }finally{delete globalThis.__cashierClient;delete globalThis.__cashierTransaction;await db.close();}
});

test('supplier PO exports escape document content and open an email draft for the selected contact',()=>{
  const order={po_number:'PO-01',supplier_name:'<script>bad()</script>',order_date:date,status:'approved',total:200,notes:'<img src=x onerror=bad()>'},lines=[{product_name:'Milk & flour',quantity:2,unit:'kg',unit_price:100,total:200}];
  const html=purchaseOrderHtml(order,lines);assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));assert.ok(html.includes('Milk &amp; flour'));
  const email=purchaseOrderEmail({email:'vendor@example.com'},order,lines);assert.ok(email.startsWith('mailto:vendor%40example.com?'));assert.ok(email.includes('PO-01'));assert.ok(!email.includes('\n'));
});

test('supplier amounts owed come from posted, dated supplier AP lines; cached balances and drafts do not become debt',async()=>{
  const f=await setup(),s=f.entities;
  await s.Supplier.update('supplier',{balance:99999});
  const posted=await s.JournalEntry.create({status:'posted',entry_date:date}),draft=await s.JournalEntry.create({status:'draft',entry_date:date}),future=await s.JournalEntry.create({status:'posted',entry_date:'2099-12-31'});
  for(const [id,credit,debit] of [[posted.id,1000,0],[posted.id,0,200],[draft.id,3000,0],[future.id,4000,0],['orphan',5000,0]])await s.JournalLine.create({journal_id:id,account_id:'payable',party_type:'supplier',party_id:'supplier',credit,debit});
  const view=await f.run({action:'supplierWorkspace',supplierId:'supplier'});
  assert.equal(view.supplier.ledger_balance,800);assert.equal(view.supplier.recorded_balance,99999);assert.equal(view.supplier.balance_difference,99199);assert.equal(view.supplier.unpaid_bills,0);
});
