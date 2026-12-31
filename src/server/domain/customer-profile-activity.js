import {accountingPeriodRange} from '../../lib/accounting-period.js';
import {businessDate} from '../../lib/business-date.js';
import {customerAcquisitionOwner} from '../../lib/customer-acquisition.js';
import {companySalesRegister, postedInvoiceStatuses} from '../../lib/company-sales.js';
import {isPrintableCustomerInvoice} from '../../lib/customer-mobile-summary.js';
import {isOrderCashInvoice} from '../../lib/customer-receipt-status.js';
import {isOpeningRecord} from '../../lib/opening-records.js';
import {principalRole} from './roles.js';
import {readRecords,rowsByIds} from './commercial-workspace.js';
import {verifiedRegisterDocuments} from './company-sales.js';
import {outletStockSnapshot} from './outlet-stock.js';
import {reportedRetailCents} from '../../lib/field-compensation.js';

const denied = () => Object.assign(Error('Customer report access is restricted.'), {status:403});
const missing = () => Object.assign(Error('Customer or point of sale not found.'), {status:404});
const money = n => Math.round(n * 100) / 100;
const newest = (a,b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id);

// Derive every account and point from the signed-in principal. A main account
// can have several independently assigned shops, including its own delivery point.
async function profileScope(client, customerId, locationId) {
  client.auth.assertModule('customers');
  const [user,employee] = await Promise.all([client.auth.me(),client.auth.staff()]);
  const role = principalRole(user,employee);
  if (!user || (user.role !== 'admin' && (!employee || employee.status !== 'active' || employee.employee_removed_at)) || role === 'driver') throw denied();
  const stores = client.asServiceRole.entities;
  const field = role === 'commercial' || role === 'hotesse';
  const customerStore = field ? stores.Customer : client.entities.Customer;
  const selected = await customerStore.get(customerId);
  if (!selected || selected.customer_removed_at) throw missing();
  const children = selected.parent_id ? [] : await readRecords(customerStore,{parent_id:selected.id});
  let accounts = [selected,...children.filter(row=>row.id!==selected.id&&!row.customer_removed_at)];
  if (role === 'commercial') {
    const visible = row=>customerAcquisitionOwner(row)===employee.id || row.salesperson_id===employee.id;
    if (!visible(selected)) throw missing();
    accounts=accounts.filter(visible);
  }
  const assignedOnly = role === 'hotesse';
  let points = await rowsByIds(stores.CustomerLocation,'customer_id',accounts.map(a=>a.id),
    assignedOnly ? {assigned_hotesse_ids:{$in:[employee.id]},is_active:{$ne:false}} : {});
  if (assignedOnly) {
    points=points.filter(p=>p.assigned_hotesse_ids?.includes(employee.id)&&p.is_active!==false);
    accounts=accounts.filter(a=>a.is_active!==false && points.some(p=>p.customer_id===a.id));
    points=points.filter(p=>accounts.some(a=>a.id===p.customer_id));
    if (!accounts.length) throw missing();
  } else {
    for (const account of accounts) {
      if (!points.some(p=>p.customer_id===account.id&&p.customer_reporting_point)) {
        points.push({id:'customer:'+account.id,customer_id:account.id,customer_reporting_point:true,name:account.business_name});
      }
    }
  }
  if (locationId) {
    const point=points.find(p=>p.id===locationId);
    if (!point) throw missing();
    points=[point];accounts=accounts.filter(a=>a.id===point.customer_id);
  }
  const byAccount=new Map(accounts.map(a=>[a.id,a]));
  const direct=new Map(points.filter(p=>p.customer_reporting_point).map(p=>[p.customer_id,p]));
  const byPoint=new Map(points.map(p=>[p.id,p]));
  function destination(row) {
    if (row.location_id) {
      const explicit=byPoint.get(row.location_id);
      if (explicit?.customer_id===row.customer_id) return explicit;
      const branch=byAccount.get(row.location_id);
      return branch?.parent_id===row.customer_id ? direct.get(branch.id) : undefined;
    }
    return direct.get(row.customer_id);
  }
  let financial = !field;
  if (financial) {
    // Match the customer invoice history's permissions before joining journal evidence.
    try {await client.entities.Invoice.count({id:'__customer_report_access__'});}
    catch (error) {if(error.status!==403)throw error; financial=false;}
  }
  return {stores,accounts,points,destination,financial,viewerId:employee?.id,canReview:user.role==='admin'};
}

async function profileDocuments(store, accounts, query={}) {
  const owned=await rowsByIds(store,'customer_id',accounts.map(a=>a.id),query);
  const branchIds=accounts.filter(a=>a.parent_id).map(a=>a.id);
  const billedThroughParent=await rowsByIds(store,'location_id',branchIds,query);
  return [...new Map([...owned,...billedThroughParent].map(row=>[row.id,row])).values()];
}

async function deliveriesFor(stores,points,accounts,orders,fields,replacements,from,to) {
  const [orderLines,fieldLines,movements]=await Promise.all([
    rowsByIds(stores.SalesOrderLine,'order_id',orders.map(r=>r.id)),
    rowsByIds(stores.FieldSaleLine,'field_sale_id',fields.map(r=>r.id)),
    rowsByIds(stores.StockMovement,'document_id',[...orders,...fields,...replacements].map(r=>r.id)),
  ]);
  const products=await rowsByIds(stores.Product,'id',[...orderLines,...fieldLines,...movements].map(r=>r.product_id));
  const parent=new Map(accounts.map(a=>[a.id,a.parent_id]));
  const documents={orders,fieldSales:fields,orderLines,fieldLines,movements,products,expiredReturns:replacements};
  return points.flatMap(point => {
    const history=outletStockSnapshot({...point,reporting_parent_id:parent.get(point.customer_id)},to,documents,{deliveriesOnly:true});
    return history.deliveries.filter(row=>row.date>=from).map(row=>({
      id:row.key,date:row.date,customer_id:point.customer_id,point:point.name,
      reference:row.document_number,lines:row.lines.map(l=>({id:l.product_id,name:l.product_name,unit:l.unit,quantity:l.quantity,lot:l.lot_number})),
    }));
  }).sort(newest);
}

async function financialActivity(stores,invoices,fields,destination,from,to) {
  const {effectiveInvoices,checkedFields,warnings,vatWarnings}=await verifiedRegisterDocuments(stores,invoices,fields,from,to);
  const register=companySalesRegister({invoices:effectiveInvoices,fieldSales:checkedFields,from,to});
  const originals=new Map([...effectiveInvoices.map(i=>['Invoice:'+i.id,i]),...checkedFields.map(f=>['Commercial supply:'+f.id,f])]);
  const sales=register.rows.map(row=>{
    const origin=originals.get(row.source+':'+row.document_id), point=destination(origin);
    return {id:row.id,date:row.date,reference:row.document_number,source:row.source,customer_id:point.customer_id,point:point.name,
      amount:row.total,invoice_id:row.source==='Invoice' && isPrintableCustomerInvoice(origin)?origin.id:null};
  });
  // Outstanding is today's unpaid balance on the selected period's invoices.
  // The account ledger balance can also include opening debt and on-account credits.
  const invoiceRows=invoices.filter(i=>i.invoice_date>=from && i.invoice_date<=to && !isOpeningRecord(i)).map(i=>{
    const point=destination(i);
    return {id:i.id,date:i.invoice_date,customer_id:point.customer_id,point:point.name,reference:i.invoice_number||i.id,
      status:i.status,amount:Number(i.total)||0,balance:!isOrderCashInvoice(i) && ['posted','overdue','partially_paid'].includes(i.status)?Number(i.balance)||0:0,
      printable:isPrintableCustomerInvoice(i)};
  }).sort(newest);
  return {sales,invoices:invoiceRows,unverified_sales:warnings+vatWarnings};
}

function deliveredProducts(deliveries) {
  const totals=new Map();
  for (const row of deliveries) for (const line of row.lines) {
    const key=JSON.stringify([line.id,line.unit]);
    const product=totals.get(key)||{id:line.id,name:line.name,unit:line.unit,quantity:0};
    product.quantity=Math.round((product.quantity+line.quantity)*1000)/1000;
    totals.set(key,product);
  }
  return [...totals.values()].sort((a,b)=>a.name.localeCompare(b.name));
}

function confirmedRetail(report) {
  const record=report.status==='reviewed'?report:report.last_confirmed;
  if (!record?.reviewed_at || !record.reviewed_by) return null;
  return reportedRetailCents({...record,report_type:'daily_sales'})===null ? null : record;
}

export async function customerProfileActivity(client, customerId, {from='',to='',locationId=''}={}) {
  const today=businessDate();
  const period=accountingPeriodRange({mode:'custom',from,to},{allowOpenEnded:true,maxDate:today});
  if (!period) throw Object.assign(Error('Choose a valid date range.'),{status:400});
  const start=period.from || '0001-01-01', end=period.to || today;
  const {stores,accounts,points,destination,financial,viewerId,canReview}=await profileScope(client,customerId,locationId);
  const inScope=rows=>rows.filter(row=>destination(row));
  const range={$gte:start,$lte:end};
  const [orders,fields,replacements,reports,staff,invoices]=await Promise.all([
    profileDocuments(stores.SalesOrder,accounts,{status:{$in:['delivered','partially_delivered','invoiced']}}).then(inScope),
    profileDocuments(stores.FieldSale,accounts,{status:'approved_posted',transaction_date:{$lte:end}}).then(inScope),
    profileDocuments(stores.SpoilageRecord,accounts,{record_type:{$in:['field_expired_return','outlet_replacement_delivery']}}).then(inScope),
    rowsByIds(stores.OutletVisit,'location_id',points.map(p=>p.id),{report_type:'daily_sales',visit_date:range}),
    rowsByIds(stores.Employee,'id',points.filter(p=>p.is_active!==false).flatMap(p=>p.assigned_hotesse_ids||[])),
    financial ? profileDocuments(stores.Invoice,accounts,{status:{$in:[...postedInvoiceStatuses,'credited']},
      $or:[{invoice_date:range},{sale_reversal_date:range}]}).then(inScope) : [],
  ]);
  const names=new Map(staff.filter(e=>e.status==='active'&&!e.employee_removed_at).map(e=>[e.id,e.full_name]));
  const byPoint=new Map(points.map(p=>[p.id,p]));
  const daily=reports.filter(r=>byPoint.get(r.location_id)?.customer_id===r.customer_id).flatMap(r=>{
    const confirmed=confirmedRetail(r);
    const mayReadWorkingCopy=canReview || Boolean(viewerId && viewerId===r.employee_id);
    if (!confirmed && !mayReadWorkingCopy) return [];
    const source=confirmed||r;
    const status=mayReadWorkingCopy ? r.status : 'reviewed';
    return [{id:r.id,date:r.visit_date,customer_id:r.customer_id,point:byPoint.get(r.location_id).name,
      employee:source.employee_name||r.employee_name||'',status,confirmed:Boolean(confirmed),
      previous_confirmation:Boolean(confirmed && status!=='reviewed'),amount:confirmed?Number(confirmed.sales_total):null,
      lines:(source.lines||[]).map(l=>({name:l.product_name,unit:l.unit,quantity:l.sold_quantity,damaged:l.damaged_quantity,closing:l.quantity,amount:l.sales_value??null}))}];
  }).sort(newest);
  const [deliveries,finance]=await Promise.all([
    deliveriesFor(stores,points,accounts,orders,fields,replacements,start,end),
    financial ? financialActivity(stores,invoices,fields.filter(f=>f.supply_kind!=='exchange'&&(f.transaction_date>=start||f.sale_reversal?.date>=start)),destination,start,end) : null,
  ]);
  const branches=accounts.map(a=>({id:a.id,name:a.business_name,address:[a.address,a.neighbourhood,a.town].filter(Boolean).join(', '),
    points:points.filter(p=>p.customer_id===a.id).map(p=>({id:p.id,name:p.name,address:[p.address,p.neighbourhood,p.town].filter(Boolean).join(', '),
      staff:p.is_active===false?[]:(p.assigned_hotesse_ids||[]).map(id=>names.get(id)).filter(Boolean)}))}));
  return {period,branches,deliveries,delivered_products:deliveredProducts(deliveries),daily,finance,totals:{
    confirmed_retail:money(daily.filter(r=>r.confirmed).reduce((n,r)=>n+r.amount,0)),deliveries:deliveries.length,
    ...(finance&&{sales:money(finance.sales.reduce((n,r)=>n+r.amount,0)),outstanding:money(finance.invoices.reduce((n,r)=>n+r.balance,0))}),
  }};
}
