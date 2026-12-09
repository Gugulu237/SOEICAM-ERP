import { itemUnitCost, stockUnit } from '../../lib/item-units.js';
import { isPurchasableItem, supplierItems } from '../../lib/supplier-catalogue.js';
import {verifiedPayableBill} from './opening-payments.js';
import { readRecords } from './commercial-workspace.js';
import { requireStaff, round2, audit } from './field-ops.js';
import { businessDate } from '../../lib/business-date.js';
import { canRecordPurchaseOrders, purchasePermissions } from '../../lib/purchase-workspace.js';
import {purchaseSettlementLimit} from './supplier-payables.js';
import { forbidden } from '../access.js';
import { principalRole } from './roles.js';

const pick = (row, fields) => Object.fromEntries(fields.split(' ').map(key => [key, row[key]]));
const billVatFields = 'subtotal tax_total purchase_vat_treatment quoted_vat_total supplier_invoice_reference';
const supplierFields = 'id name is_active supplier_removed_at supplier_items payment_terms_days';
const orderFields = 'id po_number supplier_id supplier_name order_date expected_date status total subtotal tax_total price_includes_vat requested_by_name requested_department_id requested_department_name payment_terms notes warehouse_id supplier_catalogue_review_required';
const adminOrderFields = orderFields + ' approved_by approved_at cash_disbursed historical_settlement_id';

export function purchaseProduct(item) {
  const unit = stockUnit(item);
  return {
    ...pick(item, 'id name sku inventory_type item_type category image_url attributes material_group product_family flavor size is_active configuration_status item_removed_at is_purchasable preferred_supplier_id batch_tracking lot_tracking expiry_tracking shelf_life_days'),
    unit_of_measure: unit,
    unit,
    cost: itemUnitCost(item),
  };
}

const availableSupplier = supplier => !!supplier && supplier.is_active !== false && !supplier.supplier_removed_at;

async function supplierProducts(stores, supplier, historicalIds = []) {
  const historical = new Set(historicalIds);
  const ids = [...new Set([...supplierItems(supplier).map(offer => offer.product_id), ...historical])];
  if (!supplier && !ids.length) return [];
  const byId = { id: { $in: ids } };
  const query = supplier ? { $or: [byId, { preferred_supplier_id: supplier.id }] } : byId;
  return (await readRecords(stores.Product, query))
    .filter(product => historical.has(product.id) || isPurchasableItem(product))
    .map(purchaseProduct);
}

export function canReadPurchase(role, employee, po) {
  return !!po && (role === 'admin' || (!!employee?.id && canRecordPurchaseOrders(role, employee) && po.requested_by_id === employee.id));
}

export function purchaseOrderDetail(role, order) {
  return !order || role === 'admin' ? order : pick(order, orderFields + ' requested_by_id updated_date purchase_confirmed_by purchase_confirmed_at');
}

export async function requirePurchaseActor(client, user, allowOrderEntry = false) {
  const { employee } = await requireStaff(client, user, null, 'Purchases');
  const role = principalRole(user, employee);
  if (role !== 'admin' && !(allowOrderEntry && user?.id && employee?.id && employee.user_id === user.id && canRecordPurchaseOrders(role, employee))) {
    throw forbidden(allowOrderEntry ? 'Only the General Manager and Accountant can record purchase orders.' : 'Purchases are reserved for administrators.');
  }
  client.auth.assertModule?.('purchases');
  return { role, employee };
}

export async function requirePurchasingAdmin(client, user) {
  return (await requirePurchaseActor(client, user)).employee;
}

async function purchaseReceipts(stores,order,lines){
  const receipts=await readRecords(stores.GoodsReceipt,{po_id:order.id});
  const oldIds=receipts.filter(r=>!Array.isArray(r.receipt_counts)).map(r=>r.id);
  const historical=new Map(),byId=new Map(lines.map(l=>[l.id,l]));
  for(let i=0;i<oldIds.length;i+=200){
    for(const line of await readRecords(stores.GoodsReceiptLine,{receipt_id:{$in:oldIds.slice(i,i+200)}})){
      const rows=historical.get(line.receipt_id)||[];
      rows.push({po_line_id:line.po_line_id,product_name:line.product_name,unit:byId.get(line.po_line_id)?.unit,
        ordered:line.ordered_quantity,received:line.received_quantity});
      historical.set(line.receipt_id,rows);
    }
  }
  return receipts.sort((a,b)=>String(b.receipt_date).localeCompare(String(a.receipt_date))||String(b.receipt_number).localeCompare(String(a.receipt_number)))
    .map(r=>({...pick(r,'receipt_number receipt_date id receipt_memo received_by_name status'),receipt_counts:r.receipt_counts||historical.get(r.id)||[]}));
}

export async function purchaseWorkspace(client, user, body) {
  const { role, employee } = await requirePurchaseActor(client, user, true);
  const s = client.asServiceRole.entities, permissions = purchasePermissions(role, employee);
  const visibleSupplierFields = permissions.suppliers ? supplierFields + ' email' : supplierFields;
  if (body.section === 'suppliers' && !permissions.suppliers || ['bills','payments'].includes(body.section) && !permissions.finance || body.section === 'receiving' && !permissions.receive) throw forbidden('This Purchases section is reserved for authorized purchasing, warehouse or finance staff.');
  if (body.catalogue === true) {
    const supplier = await s.Supplier.get(body.supplierId);
    if (!availableSupplier(supplier)) return { supplier: null, products: [] };
    return { supplier: pick(supplier, visibleSupplierFields), products: await supplierProducts(s, supplier) };
  }
  const orders = (await readRecords(s.PurchaseOrder, role === 'admin' ? {} : {$or:[{requested_by_id:employee.id},{status:{$in:['approved','partially_received','received','billed']}}]})).sort((a,b) =>
    String(b.order_date || '').localeCompare(String(a.order_date || '')) ||
    String(b.created_date || '').localeCompare(String(a.created_date || '')) ||
    String(b.po_number || b.id).localeCompare(String(a.po_number || a.id),undefined,{numeric:true}));
  const base = { permissions, date: businessDate(), orders: orders.map(po => pick(po, role === 'admin' ? adminOrderFields : orderFields)) };
  if (body.orderId || body.compose) {
    const order = body.orderId ? orders.find(po => po.id === body.orderId) : null;
    if (body.orderId && !order) throw forbidden('This purchase order is outside your permitted scope.');
    if (body.compose && !permissions.purchase) throw forbidden('Your role cannot prepare purchase orders.');
    const [suppliers, warehouses, lines, orderBills, orderPayments, accounts] = await Promise.all([
      readRecords(s.Supplier),
      permissions.purchase || permissions.receive ? readRecords(s.Warehouse, { is_active: true }) : [],
      order ? readRecords(s.PurchaseOrderLine, { po_id: order.id }) : [],
      order && permissions.finance ? readRecords(s.Bill, { po_id: order.id, supplier_id: order.supplier_id }) : [],
      order && permissions.finance ? readRecords(s.Payment, { po_id: order.id, party_id: order.supplier_id, payment_type: 'supplier_payment' }) : [],
      order && permissions.pay ? readRecords(s.TreasuryAccount, { is_active: true, account_type: { $in: ['cash','petty_cash','bank','mobile_money'] } }) : [],
    ]);
    const supplier = suppliers.find(v => v.id === (order?.supplier_id || body.supplierId) && (order || availableSupplier(v)));
    const products = order || body.supplierId
      ? await supplierProducts(s, availableSupplier(supplier) ? supplier : null, lines.map(line => line.product_id))
      : permissions.suppliers ? (await readRecords(s.Product)).filter(isPurchasableItem).map(purchaseProduct) : [];
    return { ...base, order: purchaseOrderDetail(role, order), supplier: supplier && pick(supplier, visibleSupplierFields),
      suppliers: suppliers.filter(v => availableSupplier(v) || v.id === order?.supplier_id).map(v => pick(v, permissions.suppliers ? 'id name is_active supplier_items' : 'id name is_active')),
      products,
      warehouses: warehouses.filter(w => !['vehicle', 'commercial_custody', 'quarantine'].includes(w.warehouse_type)).map(w => pick(w, 'id name warehouse_type is_active central_inventory_pool custodian_employee_id vehicle_id')),
      orderBills: orderBills.map(b => pick(b, 'id bill_number bill_date due_date total balance status supplier_id supplier_name po_id '+billVatFields)),
      orderPayments: orderPayments.map(p => pick(p, 'id bill_id status amount')),
      accounts: accounts.map(a=>pick(a,'id name balance account_type')),
      receipts:order&&permissions.receive?await purchaseReceipts(s,order,lines):[],
      orderLines: lines, requires_supplier_split: !!order && lines.some(l => l.supplier_id && l.supplier_id !== order.supplier_id),
    };
  }
  if (['bills','payments'].includes(body.section)) {
    const [bills, payments] = await Promise.all([readRecords(s.Bill), readRecords(s.Payment, { payment_type: 'supplier_payment' })]);
    return { ...base, bills: bills.map(b => pick(b, 'id bill_number supplier_id supplier_name po_id po_number receipt_number bill_date due_date total amount_paid balance status '+billVatFields)), payments: payments.map(p => pick(p, 'id payment_number party_id party_name amount payment_date payment_method reference status po_id bill_id treasury_account_id treasury_account_name approved_by approved_at journal_id')) };
  }
  return base;
}

// Public record endpoints must not bypass the transactional purchase forms.
export function guardPurchaseMutation(_context, entity) {
  if (['PurchaseOrder', 'PurchaseOrderLine'].includes(entity)) throw forbidden('Use the checked Purchases workspace to record orders and receive goods.');
}

export async function purchasePaymentDecision(client,user,body) {
  const {employee}=await requireStaff(client,user,['admin'],'purchase payment authorization');
  const s=client.asServiceRole.entities, payment=await s.Payment.get(body.paymentId), approving=body.action==='approvePurchasePayment';
  if(!payment || payment.payment_type!=='supplier_payment' || (!payment.po_id&&!payment.opening_bill_payment&&!payment.recurring_bill_payment))throw Error('Select a supplier purchase payment request');
  if(payment.po_id&&principalRole(user,employee)!=='admin')throw forbidden('Purchases are reserved for administrators.');
  if(payment.status===(approving?'approved':'rejected') && payment[approving?'approved_by':'rejected_by']===user.id)return {payment,reused:true};
  if(payment.status!=='pending_approval')throw Error('This request is not waiting for approval');
  if(approving&&(payment.opening_bill_payment||payment.recurring_bill_payment)){
    const bill=await s.Bill.get(payment.bill_id),supplier=await s.Supplier.get(payment.party_id),account=await s.TreasuryAccount.get(payment.treasury_account_id),amount=Number(payment.amount);
    if(!await verifiedPayableBill(s,bill)||bill.supplier_id!==payment.party_id||!supplier||supplier.is_active===false||supplier.supplier_removed_at||!account?.is_active||!Number.isFinite(amount)||amount<=0||!['open','partially_paid','overdue'].includes(bill.status)||round2(amount)>round2(bill.balance)||round2(Number(bill.total)-Number(bill.amount_paid||0))!==round2(bill.balance))throw Error('Review the opening supplier bill, active supplier and treasury account before authorizing payment');
  }else if(approving){
    const po=await s.PurchaseOrder.get(payment.po_id),supplier=await s.Supplier.get(payment.party_id),account=await s.TreasuryAccount.get(payment.treasury_account_id);
    if(!po || !['approved','partially_received','received','billed'].includes(po.status) || po.supplier_id!==payment.party_id || supplier?.is_active===false || !supplier || !account?.is_active)throw Error('Review the approved order, active supplier and treasury account before authorizing payment');
    const paid=await readRecords(s.Payment,{po_id:po.id,payment_type:'supplier_payment',status:'posted'}),amount=Number(payment.amount);
    if(!Number.isFinite(amount) || amount<=0 || round2(amount+paid.reduce((sum,p)=>sum+Number(p.amount || 0),0))>await purchaseSettlementLimit(s,po,payment.bill_id))throw Error('This request exceeds the unpaid purchase order balance');
    if(payment.bill_id){const bill=await s.Bill.get(payment.bill_id);if(!bill || !['open','partially_paid','overdue'].includes(bill.status) || bill.po_id!==po.id || bill.supplier_id!==payment.party_id || round2(amount)>round2(bill.balance) || round2(Number(bill.total)-Number(bill.amount_paid || 0))!==round2(bill.balance))throw Error('Review the current supplier bill balance before authorizing payment');}
  }
  const now=new Date().toISOString(),reason=String(body.reason || '').trim().slice(0,2000);
  const saved=await s.Payment.update(payment.id,approving?{status:'approved',approved_by:user.id,approved_at:now}:{status:'rejected',rejected_by:user.id,rejected_at:now,rejection_reason:reason});
  await audit(client.asServiceRole,{action:approving?'approve_cash_disbursement':'reject_cash_disbursement',module:'purchases',entityType:'Payment',entityId:payment.id,userId:user.id,description:`General Manager ${approving?'authorized':'refused'} ${payment.payment_number}: ${payment.amount} XAF${reason?' - '+reason:''}`});
  return {payment:saved};
}
