import {canUseTreasury,visibleTreasuryDocuments} from '../../lib/treasury-access.js';
import { requireFinishedStorage } from '../../lib/finished-product-storage.js';
import { round2, round3, nextSequence, postJournal, getRuleAccount, stockReceive, audit } from './field-ops.js';
import { readRecords } from './commercial-workspace.js';
import { stockUnit, unitFactor } from '../../lib/item-units.js';
import { businessDate } from '../../lib/business-date.js';
import { purchaseItemPostings } from '../../lib/item-posting.js';
import { canReadPurchase, purchaseOrderDetail, purchaseProduct, requirePurchaseActor } from './purchase-workspace.js';
import { forbidden } from '../access.js';
import {openingPartyLines} from '../../lib/opening-records.js';
import { isPurchasableItem, supplierCatalogue, supplierItems, supportsPurchasing } from '../../lib/supplier-catalogue.js';
import { isAssemblyInventoryType } from '../../lib/item-types.js';
import {receiptSupplierPayable,billSupplierPayable,supplierAdvanceSource} from './supplier-payables.js';
import {journalCents} from './journal-validation.js';
import {isStandardPurchaseRate,purchaseQuoteAmounts,purchaseReceiptAmounts} from '../../lib/purchase-vat.js';
import {splitIncludedVat,STANDARD_VAT_RATE} from '../../lib/sale-vat.js';
import {supplierBillVat,supplierReceiptVat} from './purchase-vat.js';

export const SUPPLIER_ACTIONS = ['supplierWorkspace','saveSupplier','saveSupplierOrder','confirmSupplierOrder','approveSupplierOrder','rejectSupplierOrder','receiveSupplierOrder','registerSupplierBill','recordSupplierBillVat'];
const pick = (row, keys) => Object.fromEntries(keys.split(' ').map(key=>[key,row[key]]));
const active = p => p && p.is_active !== false && p.configuration_status !== 'draft' && !p.item_removed_at && !p.supplier_removed_at;
const dateOf = (value, future = false) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '') || !Number.isFinite(Date.parse(value)) || new Date(value+'T12:00:00Z').toISOString().slice(0,10)!==value || (!future && value>businessDate())) throw Error('Choose a valid date'+(future?'':' no later than today'));
  return value;
};
const numberOf = (value, name, positive = false) => {
  if (!Number.isFinite(Number(value)) || Number(value)<0 || (positive && round3(value)<=0)) throw Error('Enter a valid '+name);
  return Number(value);
};
function requestKey(user,body) {
  if (!/^[a-f\d-]{36}$/i.test(body.requestKey || '')) throw Error('Reopen this form for a valid save reference');
  return `${user.id}:${body.action}:${body.requestKey}`;
}

// A supplier's date belongs to their own printed lot. A manufactured product
// can also have a recorded SOEICAM output for this exact product and lot.
async function recordedReceiptLot(stores, productId, lot, supplierId) {
  const history = (await readRecords(stores.StockMovement, {product_id:productId, lot_number:lot}))
    .filter(row=>!row.status || row.status==='approved');
  const dates = new Set(history.map(row=>row.expiry_date).filter(Boolean));
  const outputs = history.filter(row=>row.movement_type==='production_output' &&
    ['ProductionOrder','AssemblyBuild'].includes(row.document_type) && row.document_id);
  const manufacturingDates = new Set(outputs.map(row=>row.expiry_date).filter(Boolean));
  const undatedOrders = [...new Set(outputs.filter(row=>!row.expiry_date)
    .map(row=>row.production_order_id || (row.document_type==='ProductionOrder'?row.document_id:'')).filter(Boolean))];
  if(undatedOrders.length) {
    const batches=await readRecords(stores.ProductionOrder,{id:{$in:undatedOrders},batch_number:lot});
    for(const batch of batches) if(batch.expiry_date && !['cancelled','rejected'].includes(batch.status)) {
      manufacturingDates.add(batch.expiry_date);
      dates.add(batch.expiry_date);
    }
  }
  if (dates.size > 1) throw Error('The expiry date differs from the recorded expiry for this product batch');
  const [recordedDate] = dates;
  if (manufacturingDates.size) return {verified:true, expiry_date:dateOf(recordedDate,true), recordedDate};
  const purchased=history.filter(row=>row.movement_type==='purchase_receipt' && row.document_type==='GoodsReceipt' && row.document_id);
  const ids=[...new Set(purchased.map(row=>row.document_id))];
  const receipts=ids.length?await readRecords(stores.GoodsReceipt,{id:{$in:ids},supplier_id:supplierId,status:'confirmed'}):[];
  const confirmed=new Set(receipts.map(receipt=>receipt.id));
  const matching=purchased.filter(row=>confirmed.has(row.document_id));
  const expiry=matching.find(row=>row.expiry_date)?.expiry_date;
  return {verified:outputs.length>0 || matching.length>0, expiry_date:expiry?dateOf(expiry,true):'', recordedDate};
}
const supplierFields = 'id supplier_number name contact_person phone email address city tax_id category payment_terms_days is_active notes supplier_items updated_date supplier_removed_at supplier_lifecycle_revision';
async function postedSupplierBalances(svc){
  const s=svc.entities,[rules,ledgerAccounts,journals,bills,payments]=await Promise.all([readRecords(s.PostingRule,{rule_key:{$in:['supplier_payable','supplier_prepayment']},is_active:true}),readRecords(s.Account),readRecords(s.JournalEntry,{status:{$in:['posted','reversed']},entry_date:{$lte:businessDate()}}),readRecords(s.Bill),readRecords(s.Payment,{payment_type:'supplier_payment',status:'posted'})]);
  const accounts=[...new Set([...rules.map(r=>r.account_id),...ledgerAccounts.filter(a=>a.account_type==='liability'||a.account_number==='4010').map(a=>a.id),...bills.flatMap(b=>[b.opening_account_id,b.payable_account_id]),...payments.flatMap(p=>[p.supplier_prepayment_account_id,p.supplier_payable_account_id])].filter(Boolean))],totals={};
  if(!accounts.length)throw Error('Configure the supplier payable account before reviewing supplier balances');
  for(let i=0;i<journals.length;i+=100){
    const lines=await readRecords(s.JournalLine,{account_id:{$in:accounts},journal_id:{$in:journals.slice(i,i+100).map(j=>j.id)}});
    for(const raw of lines)for(const line of openingPartyLines(raw)){if(line.party_type!=='supplier'||!line.party_id || line.status&&!['posted','reversed'].includes(line.status))continue;totals[line.party_id]=round2(Number(totals[line.party_id] || 0)+Number(line.credit || 0)-Number(line.debit || 0));}
  }
  return totals;
}
async function allocateAdvances(svc,bill,user) {
  const s=svc.entities,advances=await readRecords(s.Payment,{po_id:bill.po_id,party_id:bill.supplier_id,payment_type:'supplier_payment',status:'posted'});
  let balance=journalCents(bill.balance);const planned=[];
  for(const payment of advances){
    if(payment.bill_id)continue;
    const allocations=await readRecords(s.PaymentAllocation,{payment_id:payment.id});
    const allocated=allocations.reduce((sum,a)=>sum+journalCents(a.amount),0),available=journalCents(payment.amount)-allocated;
    if(!Number.isSafeInteger(allocated)||available<0)throw Error('Reconcile supplier advance allocations before receiving more goods.');
    const amount=Math.min(balance,available);
    if(amount<=0)continue;
    const source=await supplierAdvanceSource(s,payment,bill),payable=await billSupplierPayable(s,bill,bill.bill_date);
    if(!source.prepayment&&source.account.id!==payable.id)throw Error('This legacy supplier advance was posted to another payable account. Review its original journal before applying it to this bill.');
    planned.push({payment,source,payable,amount:amount/100});balance-=amount;
  }
  for(const {payment,source,payable,amount}of planned){
    let journal;
    if(source.prepayment){
      const posted=await postJournal(svc,{entryDate:bill.bill_date,description:'Apply supplier advance '+payment.payment_number+' to '+bill.bill_number,sourceModule:'procurement',sourceDocumentType:'SupplierAdvanceAllocation',sourceDocumentId:payment.id+':'+bill.id,userId:user.id,lines:[{account_id:payable.id,debit:amount,credit:0,party_type:'supplier',party_id:bill.supplier_id},{account_id:source.account.id,debit:0,credit:amount,party_type:'supplier',party_id:bill.supplier_id}]});
      if(posted.reused)throw Error('Reconcile the existing supplier advance allocation journal before retrying.');journal=posted.journal;
    }
    await s.PaymentAllocation.create({payment_id:payment.id,payment_number:payment.payment_number,document_type:'bill',document_id:bill.id,document_number:bill.bill_number,party_type:'supplier',party_id:bill.supplier_id,party_name:bill.supplier_name,amount,allocation_date:bill.bill_date,...(journal?{journal_id:journal.id,supplier_advance_allocation:true}:{})});
  }
  return balance!==journalCents(bill.balance)?s.Bill.update(bill.id,{balance:balance/100,amount_paid:(journalCents(bill.total)-balance)/100,status:balance===0?'paid':'partially_paid'}):bill;
}
async function billForReceipt(svc, user, supplier, po, receipt) {
  const s=svc.entities;
  if(receipt.historical_settlement_id)throw Error('This pre-start receipt has an archived paid setup bill and cannot be billed again.');
  const previous=(await readRecords(s.Bill,{receipt_id:receipt.id})).find(b=>b.status!=='cancelled');
  if(previous)return allocateAdvances(svc,previous,user);
  // Historical POs may already have one bill for the whole PO. Never add a
  // second payable on top of it or manufacture an allocation to that bill.
  const poBills=await readRecords(s.Bill,{po_id:po.id});
  if(poBills.some(b=>!b.receipt_id && b.status!=='cancelled'))throw Error('This order already has a legacy bill. Reconcile it before adding another receipt bill.');
  const {account:payable,journal,value}=await receiptSupplierPayable(s,receipt,supplier.id);
  const due=new Date(receipt.receipt_date+'T12:00:00Z');due.setUTCDate(due.getUTCDate()+(po.payment_terms==='cash'?0:Number(supplier.payment_terms_days ?? 30)));
  const bill=await s.Bill.create({bill_number:await nextSequence(svc,'next_bill_number','BILL',6),supplier_id:supplier.id,supplier_name:supplier.name,po_id:po.id,po_number:po.po_number,receipt_id:receipt.id,receipt_number:receipt.receipt_number,bill_date:receipt.receipt_date,due_date:due.toISOString().slice(0,10),total:value,amount_paid:0,balance:value,status:'open',journal_id:journal.id,payable_account_id:payable.id,accounting_source:'goods_receipt',...supplierBillVat(receipt)});
  await s.GoodsReceipt.update(receipt.id,{bill_id:bill.id});
  await audit(svc,{action:'register_supplier_bill',module:'suppliers',entityType:'Bill',entityId:bill.id,userId:user.id,description:`Registered ${bill.bill_number} against the existing ${receipt.receipt_number} payable; no second journal`});
  return allocateAdvances(svc,bill,user);
}

async function recordSupplierBillVat(svc,user,body){
  const s=svc.entities,key=requestKey(user,body),input=body.supplierInvoiceVat;
  if(!['none','documented'].includes(input?.treatment))throw Error('Choose the VAT shown on the supplier invoice.');
  const bill=await s.Bill.get(body.billId);
  if(!bill||bill.accounting_source!=='goods_receipt'||['cancelled','draft'].includes(bill.status)||bill.historical_settlement_id)throw Error('Choose an active receipt-linked supplier bill.');
  const snapshot=JSON.stringify([input.treatment,input.reference,input.taxAmount,input.confirmed]);
  if(bill.supplier_vat_request_key===key){
    if(bill.supplier_vat_request_payload!==snapshot)throw Error('This supplier bill VAT has already been recorded.');
    return {bill,reused:true};
  }
  const receipt=await s.GoodsReceipt.get(bill.receipt_id);
  if(bill.purchase_vat_treatment!=='unverified'||receipt?.purchase_vat_treatment!=='unverified'||receipt.bill_id!==bill.id)throw Error('Only a supplier bill awaiting invoice VAT details can be updated.');
  const {value}=await receiptSupplierPayable(s,receipt,bill.supplier_id,bill);
  const fields=await supplierReceiptVat(s,input,bill.supplier_id,value,receipt.quoted_vat_total,receipt.supplier_vat_maximum);
  await s.GoodsReceipt.update(receipt.id,fields);
  const saved=await s.Bill.update(bill.id,{...supplierBillVat(fields),supplier_vat_request_key:key,supplier_vat_request_payload:snapshot});
  await audit(svc,{action:'record_supplier_bill_vat',module:'suppliers',entityType:'Bill',entityId:bill.id,userId:user.id,description:`Recorded supplier invoice VAT details for ${bill.bill_number}`});
  return {bill:saved};
}

export async function supplierAction(client,user,body) {
  const action=body.action;
  const { employee, role } = await requirePurchaseActor(client, user, ['saveSupplierOrder','receiveSupplierOrder'].includes(action));
  const svc=client.asServiceRole,s=svc.entities;
  if(action==='recordSupplierBillVat')return recordSupplierBillVat(svc,user,body);
  if(action==='supplierWorkspace') {
    const [suppliers,bills,ledger]=await Promise.all([readRecords(s.Supplier),readRecords(s.Bill),postedSupplierBalances(svc)]);
    const summaries=suppliers.filter(supplier=>body.includeRemoved?!!supplier.supplier_removed_at:!supplier.supplier_removed_at).map(supplier=>{
      const open=bills.filter(b=>b.supplier_id===supplier.id && !['cancelled','draft'].includes(b.status) && Number(b.balance)>0);
      return {...pick(supplier,supplierFields),ledger_balance:round2(ledger[supplier.id] || 0),recorded_balance:Number(supplier.balance || 0),balance_difference:round2(Number(supplier.balance || 0)-Number(ledger[supplier.id] || 0)),unpaid_bills:round2(open.reduce((sum,b)=>sum+Number(b.balance),0)),overdue:round2(open.filter(b=>b.due_date && b.due_date<businessDate()).reduce((sum,b)=>sum+Number(b.balance),0)),open_bill_count:open.length};
    });
    const permissions={manage:true,purchase:true,receive:true,pay:true,approve:true};
    const products=await readRecords(s.Product),catalogueProducts=products.map(purchaseProduct);
    const visibleSuppliers=summaries.map(supplier=>({...supplier,supplier_items:supplierItems(supplier)}));
    if(!body.supplierId)return {suppliers:visibleSuppliers,products:catalogueProducts,permissions,date:businessDate()};
    const supplier=visibleSuppliers.find(v=>v.id===body.supplierId);if(!supplier)throw Error('Supplier not found');
    const [orders,receipts,payments,warehouses,accounts]=await Promise.all([
      readRecords(s.PurchaseOrder,{supplier_id:supplier.id}),readRecords(s.GoodsReceipt,{supplier_id:supplier.id}),readRecords(s.Payment,{party_id:supplier.id,payment_type:'supplier_payment'}),readRecords(s.Warehouse,{is_active:true}),permissions.pay?readRecords(s.TreasuryAccount,{}):[],
    ]);
    const orderIds=orders.map(o=>o.id),orderLines=[];
    for(let i=0;i<orderIds.length;i+=100)orderLines.push(...await readRecords(s.PurchaseOrderLine,{po_id:{$in:orderIds.slice(i,i+100)}}));
    return {suppliers:visibleSuppliers,supplier,permissions,date:businessDate(),
      products:catalogueProducts,
      orders:orders.map(o=>({...o,...(role==='cashier'?{cash_treasury_account_id:undefined,cash_treasury_account_name:undefined}:{}),requires_supplier_split:orderLines.some(l=>l.po_id===o.id && l.supplier_id && l.supplier_id!==o.supplier_id)})),orderLines,receipts,bills:bills.filter(b=>b.supplier_id===supplier.id),payments:visibleTreasuryDocuments(role,payments,accounts).map(p=>pick(p,'id payment_number party_name amount payment_date payment_method reference status po_id bill_id treasury_account_id treasury_account_name approved_by approved_at journal_id')),
      warehouses:warehouses.filter(w=>!['vehicle','commercial_custody','quarantine'].includes(w.warehouse_type)).map(w=>pick(w,'id name warehouse_type is_active central_inventory_pool custodian_employee_id vehicle_id')),
      accounts:accounts.filter(a=>a.is_active!==false&&canUseTreasury(role,a)).map(a=>pick(a,'id name balance account_type'))};
  }
  if(action==='saveSupplier') {
    const key=requestKey(user,body),form=body.supplier || {},existing=body.supplierId?await s.Supplier.get(body.supplierId):null,snapshot=JSON.stringify(form);
    if(body.supplierId && !existing)throw Error('Supplier not found');
    if(existing?.supplier_removed_at)throw Error('Restore this supplier before editing its details.');
    if(!body.supplierId){const previous=(await readRecords(s.Supplier,{supplier_request_key:key}))[0];if(previous){if(previous.supplier_request_payload!==snapshot)throw Error('This supplier was already saved. Open Manage supplier to change its details.');return {supplier:previous,reused:true};}}
    const name=String(form.name || '').trim();if(!name || name.length>160)throw Error('Enter the supplier name (up to 160 characters)');
    const terms=Number(form.payment_terms_days ?? 30);if(!Number.isInteger(terms) || terms<0 || terms>3650)throw Error('Payment terms must be 0 to 3,650 days');
    const email=String(form.email || '').trim();if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Enter a valid supplier email');
    const items=form.supplier_items ?? supplierItems(existing);if(!Array.isArray(items) || items.length>1000)throw Error('Choose up to 1,000 supplier items');
    const catalogue=[],seen=new Set(),products=new Map((await readRecords(s.Product,{id:{$in:items.map(r=>r?.product_id).filter(Boolean)}})).map(p=>[p.id,p]));
    const savedOffers = new Map(supplierItems(existing).map(offer => [offer.product_id, offer]));
    for (const row of items) {
      if (!row || seen.has(row.product_id)) throw Error('Each item may appear only once');
      seen.add(row.product_id);
      const product = products.get(row.product_id), previous = savedOffers.get(row.product_id);
      if (!isPurchasableItem(product)) {
        if (!previous) throw Error('Choose an active item eligible for purchasing.');
        catalogue.push(previous);
        continue;
      }
      catalogue.push({product_id:product.id,unit:stockUnit(product),unit_price:round2(numberOf(row.unit_price,'supplier unit price')),supplier_code:String(row.supplier_code || '').trim().slice(0,100)});
    }
    const data={name,email,payment_terms_days:terms,supplier_items:catalogue,is_active:form.is_active!==false};
    for(const field of ['contact_person','phone','address','city','tax_id','category','notes'])data[field]=String(form[field] || '').trim().slice(0,field==='notes'?4000:500);
    const supplier=existing?await s.Supplier.update(existing.id,data):await s.Supplier.create({...data,supplier_number:'S-'+crypto.randomUUID().slice(0,8).toUpperCase(),supplier_request_key:key,supplier_request_payload:snapshot,balance:0});
    await audit(svc,{action:existing?'edit_supplier':'create_supplier',module:'suppliers',entityType:'Supplier',entityId:supplier.id,userId:user.id,description:`${existing?'Updated':'Created'} ${supplier.name} with ${catalogue.length} supplier items`});
    return {supplier};
  }
  const po=body.orderId?await s.PurchaseOrder.get(body.orderId):null;
  if(action==='rejectSupplierOrder') {
    if(po?.status==='cancelled' && po.rejected_by===user.id)return {order:po,reused:true};
    if(!po || po.status!=='pending_approval')throw Error('Select a purchase order awaiting approval');
    const reason=String(body.reason || '').trim().slice(0,2000);
    const order=await s.PurchaseOrder.update(po.id,{status:'cancelled',rejected_by:user.id,rejected_at:new Date().toISOString(),rejection_reason:reason});
    await audit(svc,{action:'reject',module:'procurement',entityType:'PurchaseOrder',entityId:po.id,userId:user.id,description:`General Manager refused ${po.po_number}${reason?': '+reason:''}`});return {order};
  }
  if(action==='confirmSupplierOrder'||action==='approveSupplierOrder') {
    if(['approved','partially_received','received','billed'].includes(po?.status)&&(po.purchase_confirmed_by===user.id||po.approved_by===user.id))return {order:po,reused:true};
    if(!po || po.status!=='pending_approval')throw Error('Select a purchase order awaiting approval');
    const supplier=await s.Supplier.get(po.supplier_id),lines=await readRecords(s.PurchaseOrderLine,{po_id:po.id});
    if(!active(supplier) || !lines.length || lines.some(l=>l.supplier_id && l.supplier_id!==supplier.id))throw Error('Review the supplier and items. Mixed supplier orders must be split before approval.');
    const products=new Map((await readRecords(s.Product,{id:{$in:lines.map(line=>line.product_id)}})).map(product=>[product.id,product]));
    const supplied=new Set(supplierCatalogue(supplier,[...products.values()]).map(p=>p.id));
    if(lines.some(l=>!supplied.has(l.product_id)))throw Error('Procurement must confirm these materials in the supplier catalogue before General Manager approval.');
    let total=0;
    const finishedLines = [];
    for(const l of lines){
      const product=products.get(l.product_id),quantity=numberOf(l.quantity,'purchase quantity',true),cost=numberOf(l.unit_price,'unit price'),tax=numberOf(l.tax_rate || 0,'tax rate');
      if(!isPurchasableItem(product) || tax>100 || po.price_includes_vat===true&&!isStandardPurchaseRate(tax))throw Error('Review the active purchase items and tax rates before approval');
      unitFactor(l.unit || stockUnit(product),stockUnit(product));
      const net=round2(quantity*cost);
      const gross=po.price_includes_vat===true?purchaseQuoteAmounts(quantity,cost,tax,true).total:round2(net+round2(net*tax/100));
      if(round2(l.total)!==gross || Number(l.received_quantity || 0)!==0)throw Error('Reconcile purchase quantities, prices and totals before approval');
      if(isAssemblyInventoryType(product.inventory_type) && !l.finished_purchase_authorized)finishedLines.push(l.id);
      total=round2(total+gross);
    }
    if(!Number.isFinite(Number(po.total)) || round2(po.total)!==total)throw Error('Reconcile the purchase order total before approval');
    for (const id of finishedLines) await s.PurchaseOrderLine.update(id,{finished_purchase_authorized:true});
    const order=await s.PurchaseOrder.update(po.id,{status:'approved',supplier_catalogue_review_required:false,purchase_confirmed_by:user.id,purchase_confirmed_at:new Date().toISOString()});
    await audit(svc,{action:'confirm_supplier_order',module:'procurement',entityType:'PurchaseOrder',entityId:po.id,userId:user.id,description:`Confirmed existing order ${po.po_number}`});return {order};
  }
  if(action==='saveSupplierOrder') {
    if (body.orderId && role !== 'admin' && !canReadPurchase(role, employee, po)) throw forbidden('This purchase order is outside your permitted scope.');
    const key=requestKey(user,body)+':'+(body.orderId || 'new'),form=body.order || {};
    const snapshot=JSON.stringify([form,body.status]);
    const previous=(await readRecords(s.PurchaseOrder,{supplier_request_key:key}))[0];
    if(previous){
      if (!canReadPurchase(role, employee, previous)) throw forbidden('This purchase order is outside your permitted scope.');
      if(previous.supplier_request_payload!==snapshot || body.orderId && previous.id!==body.orderId)throw Error('This purchase order was already saved. Open it to make changes.');
      return {order:purchaseOrderDetail(role, previous),reused:true};
    }
    if(body.orderId && (!po || po.status!=='draft'))throw Error('Only a draft purchase order can be edited');
    if(po?.updated_date && form.updated_date && String(po.updated_date)!==String(form.updated_date))throw Error('This draft changed while you were editing. Reopen it before saving.');
    const supplier=await s.Supplier.get(form.supplier_id);if(!active(supplier))throw Error('Select an active supplier');
    if(po && po.supplier_id!==supplier.id)throw Error('Keep this purchase order with its original supplier');
    if(!['draft','confirmed','pending_approval'].includes(body.status))throw Error('Save a draft or confirm the purchase order');
    const status=body.status==='draft'?'draft':'approved';
    dateOf(form.order_date);if(form.expected_date){dateOf(form.expected_date,true);if(form.expected_date<form.order_date)throw Error('Expected delivery must be on or after the order date');}
    const warehouse=form.warehouse_id?await s.Warehouse.get(form.warehouse_id):null;
    if(form.warehouse_id && (!active(warehouse) || ['vehicle','commercial_custody','quarantine'].includes(warehouse.warehouse_type)))throw Error('Choose an active receiving warehouse');
    if(!Array.isArray(form.lines) || !form.lines.length || form.lines.length>200)throw Error('Add 1 to 200 purchase items');
    if(form.price_includes_vat!=null&&typeof form.price_includes_vat!=='boolean')throw Error('Choose a valid purchase price basis.');
    const includesVat=form.price_includes_vat===true;
    if(po&&(po.price_includes_vat===true)!==includesVat)throw Error('Keep the original purchase order price basis.');
    const lines=[],products=new Map((await readRecords(s.Product,{id:{$in:form.lines.map(r=>r?.product_id).filter(Boolean)}})).map(p=>[p.id,p]));
    const linked = new Set(supplierCatalogue(supplier,[...products.values()]).map(p=>p.id));
    for(const row of form.lines){
      const p=products.get(row?.product_id);
      if(!isPurchasableItem(p))throw Error('The selected inventory item is not eligible for purchasing.');
      if(!linked.has(p.id))throw Error('Choose goods linked to this supplier. Procurement must update Items supplied before ordering other goods.');
      if(warehouse)requireFinishedStorage(p,warehouse);
      const quantity=round3(numberOf(row.quantity,'purchase quantity',true)),cost=round2(numberOf(row.unit_price,'unit price')),tax=numberOf(row.tax_rate || 0,'tax rate');
      if(includesVat&&!isStandardPurchaseRate(tax))throw Error('Choose standard included VAT or no VAT for each purchase item.');
      if(tax>100)throw Error('Tax rate cannot exceed 100%');
      const {tax:taxAmount,total}=purchaseQuoteAmounts(quantity,cost,tax,includesVat);
      journalCents(total);
      lines.push({supplier_id:supplier.id,supplier_name:supplier.name,product_id:p.id,product_name:p.name,unit:stockUnit(p),quantity,unit_price:cost,tax_rate:tax,tax_amount:taxAmount,total,received_quantity:0,
        ...(isAssemblyInventoryType(p.inventory_type)?{finished_purchase_authorized:true}:{}),
      });
    }
    const total=round2(lines.reduce((sum,l)=>sum+l.total,0)),tax=round2(lines.reduce((sum,l)=>sum+l.tax_amount,0));
    journalCents(total);
    const data={supplier_id:supplier.id,supplier_name:supplier.name,warehouse_id:warehouse?.id || '',order_date:form.order_date,expected_date:form.expected_date || '',payment_terms:form.payment_terms==='cash'?'cash':'credit',notes:String(form.notes || '').slice(0,4000),requested_by_id:po?.requested_by_id || employee?.id || user.id,requested_by_name:po?.requested_by_name || employee?.full_name || user.full_name || user.email,requested_department_id:po?.requested_department_id || employee?.department_id || '',subtotal:round2(total-tax),tax_total:tax,total,...(includesVat?{price_includes_vat:true}:{})};
    const savedData={...data,status,...(status==='approved'?{purchase_confirmed_by:user.id,purchase_confirmed_at:new Date().toISOString()}:{}),supplier_request_key:key,supplier_request_payload:snapshot};
    const order=po?await s.PurchaseOrder.update(po.id,savedData):await s.PurchaseOrder.create({...savedData,po_number:await nextSequence(svc,'next_po_number','PO',5)});
    if(po)await s.PurchaseOrderLine.deleteMany({po_id:po.id});
    await s.PurchaseOrderLine.bulkCreate(lines.map(l=>({...l,po_id:order.id})));
    await audit(svc,{action:status==='draft'?'save_supplier_order':'confirm_supplier_order',module:'procurement',entityType:'PurchaseOrder',entityId:order.id,userId:user.id,description:`${order.po_number}: ${status==='draft'?'draft':'ready to receive'}`});return {order:purchaseOrderDetail(role, order)};
  }
  if(!po)throw Error('Purchase order not found');
  const supplier=await s.Supplier.get(po.supplier_id);if(!supplier)throw Error('Supplier not found');
  if(action==='registerSupplierBill') {
    const receipts=(await readRecords(s.GoodsReceipt,{po_id:po.id,status:'confirmed'})).filter(r=>!body.receiptId || r.id===body.receiptId);
    if(!receipts.length)throw Error('Receive the goods before registering their bill');
    const bills=[];for(const receipt of receipts)bills.push(await billForReceipt(svc,user,supplier,po,receipt));return {bills};
  }
  if(action!=='receiveSupplierOrder')throw Error('Unknown supplier action');
  const memo=body.memo==null?'':body.memo;
  if(typeof memo!=='string'||memo.length>2000)throw Error('Keep the receipt memo within 2000 characters.');
  const note=memo.trim();
  const key=requestKey(user,body),snapshot=JSON.stringify([po.id,body.date,body.warehouseId || '',body.lines,...(body.supplierInvoiceVat==null?[]:[body.supplierInvoiceVat]),...(note?[note]:[])]);
  const previous=(await readRecords(s.GoodsReceipt,{supplier_request_key:key}))[0];if(previous){if(previous.supplier_request_payload!==snapshot)throw Error('This receipt was already recorded. Refresh the order before receiving more goods.');return {receipt:previous,reused:true};}
  if(po.supplier_catalogue_review_required)throw Error('Confirm the supplier materials before receiving goods.');
  if(!['approved','partially_received'].includes(po.status))throw Error('Receive only a confirmed purchase order with quantities outstanding');
  const date=dateOf(body.date);if(date<po.order_date)throw Error('Receipt date must be on or after the order date');
  const warehouse=await s.Warehouse.get(body.warehouseId || po.warehouse_id);if(!active(warehouse) || ['vehicle','commercial_custody','quarantine'].includes(warehouse.warehouse_type))throw Error('Select an active receiving warehouse');
  const poLines=await readRecords(s.PurchaseOrderLine,{po_id:po.id}),rows=body.lines;
  if(poLines.some(l=>l.supplier_id && l.supplier_id!==po.supplier_id))throw Error('This legacy order contains several suppliers. Split or reconcile it before receiving and billing through one supplier.');
  if(!Array.isArray(rows) || !rows.length || rows.length>200)throw Error('Enter received quantities');
  const seen=new Set(),accepted=[],includesVat=po.price_includes_vat===true;
  const pastLines=po.supplier_request_key&&!includesVat?await readRecords(s.GoodsReceiptLine,{po_line_id:{$in:poLines.map(l=>l.id)}}):[];
  const products=new Map((await readRecords(s.Product,{id:{$in:poLines.map(l=>l.product_id)}})).map(p=>[p.id,p]));
  for(const row of rows){
    if(!row || seen.has(row.po_line_id))throw Error('Each order line may be received once per receipt');
    seen.add(row.po_line_id);
    const l=poLines.find(v=>v.id===row.po_line_id);
    if(!l || (l.supplier_id && l.supplier_id!==supplier.id))throw Error('The received item does not belong to this supplier order');
    const quantity=numberOf(row.quantity,'received quantity'),remaining=Math.max(0,round3(Number(l.quantity)-Number(l.received_quantity || 0)));
    if(!['number','string'].includes(typeof row.quantity)||!String(row.quantity).trim()||quantity!==round3(quantity)||quantity>1e9)throw Error('Enter a valid received quantity.');
    if(row.expected_remaining!==undefined && row.expected_remaining!==remaining)throw Error('This order changed. Reopen it to check the remaining quantities.');
    if(!quantity)continue;

    const p=products.get(l.product_id);
    if(!active(p) || !supportsPurchasing(p) || isAssemblyInventoryType(p.inventory_type) && l.finished_purchase_authorized!==true && !isPurchasableItem(p))throw Error('Only active inventory items eligible for the purchase can be received into stock');
    requireFinishedStorage(p,warehouse);
    // Older clients may supply a printed lot. A quantity-only receipt never borrows
    // a previous lot for the SKU, including earlier partial deliveries on this PO.
    const linkedLot=String(l.lot_number || l.batch_number || '').trim();
    const suppliedLot=String(row.lot_number || '').trim();
    if(suppliedLot && linkedLot && suppliedLot!==linkedLot)throw Error('The batch number differs from the one on this purchase order line.');
    const reference=suppliedLot || linkedLot;
    if(reference.length>80)throw Error('Enter the printed batch/lot number for '+p.name);
    const known=reference?await recordedReceiptLot(s,p.id,reference,supplier.id):{};
    const lot=suppliedLot || (known.verified?linkedLot:'');
    const expiry=row.expiry_date || known.expiry_date || '';
    if(expiry){dateOf(expiry,true);if(expiry<=date)throw Error('Received stock must expire after the receipt date');}
    if(known.recordedDate && expiry && expiry!==known.recordedDate)throw Error('The expiry date differs from the recorded expiry for this product batch');
    const price=numberOf(l.unit_price,'quoted unit price'),tax=numberOf(l.tax_rate || 0,'quoted tax rate');
    if(tax>100||includesVat&&!isStandardPurchaseRate(tax))throw Error('Review the purchase order tax rate');
    const factor=unitFactor(l.unit || stockUnit(p),stockUnit(p)),stockQuantity=round3(quantity*factor);
    if(stockQuantity<=0)throw Error('Received quantity is too small for the inventory U/M');
    if(includesVat&&purchaseQuoteAmounts(l.quantity,price,tax,true).total!==Number(l.total))throw Error('Reconcile the approved purchase item total before receiving more goods.');
    const amounts=purchaseReceiptAmounts(l,quantity,includesVat);
    let gross=amounts.total;
    // The final part absorbs the per-receipt rounding cent, so the bills for a
    // managed order total exactly its approved value after partial deliveries.
    if(!includesVat && po.supplier_request_key && quantity===remaining)gross=round2(Number(l.total)-pastLines.filter(r=>r.po_line_id===l.id).reduce((sum,r)=>sum+Number(r.total || 0),0));
    if(gross<0 || !Number.isFinite(gross))throw Error('Reconcile the earlier received value before receiving more goods');
    accepted.push({line:l,product:p,quantity,stockQuantity,lot,expiry,gross,cost:gross/stockQuantity,quotedTax:includesVat?amounts.tax:splitIncludedVat(gross,tax).tax});
  }
  const quantities=new Map(accepted.map(r=>[r.line.id,r.quantity]));
  const counts=poLines.map(l=>({po_line_id:l.id,product_name:l.product_name,unit:l.unit,ordered:Number(l.quantity),
    expected:Math.max(0,round3(Number(l.quantity)-Number(l.received_quantity||0))),received:quantities.get(l.id)||0})).filter(c=>c.expected||c.received);
  if(counts.some(c=>c.expected!==c.received)&&!note)throw Error('Explain the difference between the expected and received quantities.');
  const receiptDetails={receipt_memo:note,receipt_counts:counts,received_by:user.id,received_by_name:employee?.full_name||user.full_name||user.email||user.id};
  if(!accepted.length){
    const receipt=await s.GoodsReceipt.create({receipt_number:await nextSequence(svc,'next_receipt_number','GR',6),po_id:po.id,supplier_id:supplier.id,supplier_name:supplier.name,warehouse_id:warehouse.id,receipt_date:date,
      status:'not_received',total:0,supplier_request_key:key,supplier_request_payload:snapshot,...receiptDetails});
    await audit(svc,{action:'goods_not_received',module:'suppliers',entityType:'GoodsReceipt',entityId:receipt.id,userId:user.id,description:receipt.receipt_number+' / '+po.po_number+' / '+note});
    return {receipt};
  }
  const total=round2(accepted.reduce((sum,r)=>sum+r.gross,0));if(total<=0)throw Error('Receiving requires a positive purchase value');
  const quotedTax=round2(accepted.reduce((sum,r)=>sum+r.quotedTax,0));
  const taxInput=body.supplierInvoiceVat??(includesVat?{treatment:'unverified'}:null);
  const maximumTax=includesVat?Math.max(quotedTax,round2(accepted.reduce((sum,r)=>sum+splitIncludedVat(r.gross,STANDARD_VAT_RATE).tax,0))):undefined;
  const vat=taxInput===null?{}:await supplierReceiptVat(s,taxInput,supplier.id,total,quotedTax,maximumTax);
  const receipt=await s.GoodsReceipt.create({receipt_number:await nextSequence(svc,'next_receipt_number','GR',6),po_id:po.id,supplier_id:supplier.id,supplier_name:supplier.name,warehouse_id:warehouse.id,receipt_date:date,status:'confirmed',total,supplier_request_key:key,supplier_request_payload:snapshot,...receiptDetails,...vat});
  for(const r of accepted){
    await s.GoodsReceiptLine.create({receipt_id:receipt.id,po_line_id:r.line.id,product_id:r.product.id,product_name:r.product.name,ordered_quantity:r.line.quantity,received_quantity:r.quantity,unit_cost:r.line.unit_price,lot_number:r.lot,expiry_date:r.expiry || undefined,total:r.gross,stock_quantity:r.stockQuantity});
    await stockReceive(svc,{productId:r.product.id,productName:r.product.name,warehouseId:warehouse.id,warehouseName:warehouse.name,quantity:r.stockQuantity,unitCost:r.cost,totalValue:r.gross,lotNumber:r.lot,expiryDate:r.expiry,documentType:'GoodsReceipt',documentId:receipt.id,movementType:'purchase_receipt',movementDate:date});
    const balances=await readRecords(s.StockBalance,{product_id:r.product.id}),qty=balances.reduce((sum,b)=>sum+Number(b.quantity || 0),0),value=balances.reduce((sum,b)=>sum+Number(b.total_value || 0),0);
    await s.Product.update(r.product.id,{current_cost:qty>0?round2(value/qty):round2(r.cost)});
    await s.PurchaseOrderLine.update(r.line.id,{received_quantity:round3(Number(r.line.received_quantity || 0)+r.quantity)});
  }
  const payable=await getRuleAccount(svc,'supplier_payable');
  const inventoryLines=await purchaseItemPostings(s,accepted.map(r=>({product_id:r.product.id,total:r.gross})),{
    total,
    fallback:(_field, product)=>getRuleAccount(svc,isAssemblyInventoryType(product.inventory_type)?'finished_goods_inventory':'raw_material_inventory'),
  });
  const {journal}=await postJournal(svc,{entryDate:date,description:`Goods received ${receipt.receipt_number} - ${po.po_number}`,sourceModule:'procurement',sourceDocumentType:'GoodsReceipt',sourceDocumentId:receipt.id,userId:user.id,lines:[...inventoryLines,{account_id:payable.id,account_number:payable.account_number,account_name:payable.account_name,debit:0,credit:total,party_type:'supplier',party_id:supplier.id}]});
  await s.GoodsReceipt.update(receipt.id,{journal_id:journal.id});
  await s.Supplier.update(supplier.id,{balance:round2(Number(supplier.balance || 0)+total)});
  const updated=await readRecords(s.PurchaseOrderLine,{po_id:po.id});
  await s.PurchaseOrder.update(po.id,{warehouse_id:warehouse.id,...(counts.some(c=>c.received>c.expected)?{supplier_has_overdelivery:true}:{}),status:updated.every(l=>round3(l.received_quantity)>=round3(l.quantity))?'received':'partially_received'});
  const bill=await billForReceipt(svc,user,supplier,po,receipt);
  await audit(svc,{action:'goods_receipt',module:'suppliers',entityType:'GoodsReceipt',entityId:receipt.id,userId:user.id,description:`${receipt.receipt_number}: received ${accepted.length} lines for ${po.po_number}; linked ${bill.bill_number}`});
  return role==='admin'?{receipt,bill:await s.Bill.get(bill.id)}:{receipt};
}
