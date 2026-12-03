import {eligibleStockRecipient,STOCK_RECIPIENT_ROLES} from './employee-custody.js';
import {saleSlipPhotos,sameSaleSlipPhotos,SALE_SLIP_POLICY} from './sale-slip.js';
import {splitIncludedVat,STANDARD_VAT_RATE} from '../../lib/sale-vat.js';
import {FEATURE_AUTHORITY,principalRole} from './roles.js';
import {isOpeningRecord} from '../../lib/opening-records.js';
import {salesStockSource} from './sales-stock-source.js';
import {assertRunSupplyStock} from './commercial-runs.js';
import { requireStaff, nextSequence, postJournal, stockIssue, getRuleAccount, audit, round2, round3, today } from './field-ops.js';
import { readRecords } from './commercial-workspace.js';
import { periodDates, finishedProduct } from './commercial-rules.js';
import { saleItemPostings } from '../../lib/item-posting.js';
import { stockUnit } from '../../lib/item-units.js';
import { INVOICE_COMPANY_FIELDS, invoiceCompany, invoiceDefaults, cleanInvoiceOptions, safeInvoiceLogo } from '../../lib/invoice-documents.js';
import { postedInvoiceStatuses, saleReadMetadata, saleProductMetadata } from '../../lib/company-sales.js';
import {salesDeliveryPoints} from './sales-delivery-points.js';
import {centralizedInventoryPolicy,assertCentralInventory} from './centralized-inventory-policy.js';
import {cashDestinationId,cashSaleDestination,cashSaleOptions,recordCashSaleReceipt} from './sale-treasury.js';
import {INVOICE_VAT_CORRECTION_TYPE,verifyInvoiceVatCorrection} from './invoice-vat-correction-evidence.js';
import {invoiceVatLineTaxes} from './invoice-vat-document-lines.js';
import {canReviewSaleSlip} from './sale-slip-evidence.js';

export const CASHIER_INVOICE_ACTIONS=['invoiceWorkspace','invoiceDetail','customizeSalesInvoice'];
export const INVOICE_ACTIONS = ['invoiceWorkspace','invoiceDetail','invoiceSource','createSalesInvoice','customizeSalesInvoice','saveInvoiceCompany'];
const pick = (row, keys) => Object.fromEntries(keys.split(' ').map(key=>[key,row?.[key]]));
const fieldDiscount=(line,source)=>round2(Number(line.quantity)*Number(line.unit_price)-Number(line.line_total)-(line.price_includes_vat||source.price_includes_vat?Number(line.tax_amount||0):0))||0;
const addDays = (date,days) => new Date(Date.parse(date+'T00:00:00Z')+Number(days || 0)*86400000).toISOString().slice(0,10);
const issued = invoice => !['cancelled','credited'].includes(invoice.status);
function dateOf(date) { periodDates(date,date); return date; }
const safeNumber = (value,label,positive=false) => { const n=Number(value); if(value==null || value==='' || !Number.isFinite(n) || n<0 || (positive && n<=0) || n>1e12)throw Error('Review '+label+'.'); return n; };

function fieldInvoiceLines(source, lines) {
  return lines.map(line=>({
    product_id:line.product_id,product_name:line.product_name,quantity:Number(line.quantity),unit:line.unit,
    unit_price:Number(line.unit_price),discount_amount:fieldDiscount(line,source),tax_amount:round2(line.tax_amount),
    tax_rate:line.tax_rate,price_includes_vat:source.price_includes_vat===true||line.price_includes_vat===true,
    total:round2(Number(line.line_total)+Number(line.tax_amount || 0)),
  }));
}

// Validate the saved quote first, then extract the current VAT from that same
// gross. Old tax-exclusive unit prices retain their original basis.
function orderInvoiceQuote(source, sourceLines) {
  if(!sourceLines.length || sourceLines.length>200)throw Error('Save 1 to 200 order lines before invoicing.');
  let savedTaxTotal=0;
  const lines=sourceLines.map(line=>{
    const quantity=round3(safeNumber(line.quantity,'quantity',true));
    const unitPrice=safeNumber(line.unit_price,'unit price');
    const discount=round2(safeNumber(line.discount_amount || 0,'discount'));
    const savedRate=safeNumber(line.tax_rate || 0,'tax rate');
    if(quantity!==Number(line.quantity))throw Error('Use quantities with at most three decimal places.');
    if(savedRate>100 || discount>round2(quantity*unitPrice))throw Error('Review line discounts and tax rates.');
    const amount=round2(quantity*unitPrice-discount);
    const included=source.price_includes_vat===true||line.price_includes_vat===true;
    const savedTax=included?splitIncludedVat(amount,savedRate).tax:round2(amount*savedRate/100);
    const gross=included?amount:round2(amount+savedTax);
    if(gross!==round2(line.total) || savedTax!==round2(line.tax_amount))throw Error('Saved order line totals do not match quantities, prices and taxes. Save corrected lines first.');
    savedTaxTotal=round2(savedTaxTotal+savedTax);
    return {
      product_id:line.product_id,product_name:line.product_name,quantity,unit:line.unit,unit_price:unitPrice,
      price_includes_vat:included||savedTax===0,discount_amount:discount,tax_rate:STANDARD_VAT_RATE,
      tax_amount:splitIncludedVat(gross,STANDARD_VAT_RATE).tax,total:gross,
    };
  });
  const total=round2(lines.reduce((sum,line)=>sum+line.total,0));
  const tax=round2(lines.reduce((sum,line)=>sum+line.tax_amount,0));
  if(total<=0 || total!==round2(source.total) || savedTaxTotal!==round2(source.tax_total))throw Error('Saved order totals do not match its lines. Save the corrected order first.');
  return {lines,subtotal:round2(total-tax),tax,total,priceIncludesVat:lines.every(line=>line.price_includes_vat)};
}
async function recordsByIds(store, ids) {
  const rows=[]; const unique=[...new Set(ids.filter(Boolean))];
  for(let i=0;i<unique.length;i+=100)rows.push(...await readRecords(store,{id:{$in:unique.slice(i,i+100)}}));
  return rows;
}
async function sourceJournal(stores, source, type) {
  const journal=source.journal_id?await stores.JournalEntry.get(source.journal_id):null;
  if(!journal || journal.status!=='posted' || journal.source_document_id!==source.id || journal.source_document_type!==type)throw Error('The source sale has no matching posted journal. Reconcile it before issuing an invoice.');
  return journal;
}
async function invoiceVatDocument(stores,invoice,invoiceLines,originalJournal) {
  const marked=Object.hasOwn(invoice,'invoice_vat_correction');
  if(!invoice.sales_order_id&&!marked)return null;
  const reconcile=()=>Object.assign(Error('Accounting review is required before displaying the invoice VAT correction.'),{status:409});
  const journals=await readRecords(stores.JournalEntry,{source_module:'sales',source_document_type:INVOICE_VAT_CORRECTION_TYPE,source_document_id:invoice.id});
  if(!marked&&!journals.length)return null;
  if(!marked||!originalJournal||journals.length!==1)throw reconcile();
  const [journal]=journals;
  const [originalLines,lines]=await Promise.all([
    readRecords(stores.JournalLine,{journal_id:originalJournal.id}),
    readRecords(stores.JournalLine,{journal_id:journal.id}),
  ]);
  const accounts=new Map((await recordsByIds(stores.Account,[...originalLines,...lines].map(line=>line.account_id))).map(account=>[account.id,account]));
  try {
    const {marker}=verifyInvoiceVatCorrection({invoice,originalJournal,originalLines,journal,lines,accounts});
    const taxes=invoiceVatLineTaxes(invoice,invoiceLines,marker);
    const issuedAt=new Date(marker.recorded_at);
    if(typeof marker.recorded_at!=='string'||!Number.isFinite(issuedAt.getTime())||issuedAt.toISOString()!==marker.recorded_at)throw reconcile();
    return {taxes,subtotal:Number(marker.subtotal),taxTotal:Number(marker.tax_total),reference:{number:'VAT-'+invoice.invoice_number,issued_date:marker.recorded_at.slice(0,10),accounting_date:marker.date,journal_number:journal.journal_number}};
  }catch{throw reconcile();}
}
function reviewableSaleSlips(source, reviewer, invoice) {
  const photos = source?.receipt_file_uris;
  if (!reviewer || !Array.isArray(photos) || !photos.length) return;
  if (!canReviewSaleSlip(reviewer.user, reviewer.employee, {
    recordedBy: source.sales_supply_recorded_by || source.recorded_by || invoice?.recorded_by,
    employeeId: source.salesperson_id || source.commercial_id || invoice?.salesperson_id,
  })) return;
  return photos.filter(uri => typeof uri === 'string' && uri.startsWith('private/'));
}

export async function loadInvoiceDocument(stores,id,invoice=undefined,{original=false,reviewer}={}) {
  invoice??=await stores.Invoice.get(id);
  if(!invoice||invoice.id!==id)throw Error('Invoice not found.');
  const [lines,settings,customer,journal]=await Promise.all([readRecords(stores.InvoiceLine,{invoice_id:id}),readRecords(stores.CompanySettings),stores.Customer.get(invoice.customer_id),invoice.journal_id?stores.JournalEntry.get(invoice.journal_id):null]);
  if(isOpeningRecord(invoice))throw Error('This is an opening receivable. View its original reference and balance in Receivables.');
  if(!lines.length)throw Error('This invoice has no saved lines. Reconcile its source order before printing it.');
  let customerBalance=round2(invoice.balance),customerPaid=round2(invoice.amount_paid),source=null;
  if(invoice.field_sale_id) {
    const field=await stores.FieldSale.get(invoice.field_sale_id);
    source=field;
    if(!field || field.status!=='approved_posted' || field.journal_id!==invoice.journal_id)throw Error('The linked Commercial supply needs reconciliation.');
    customerBalance=round2(field.amount_due); customerPaid=field.sale_reversal?round2(field.sale_reversal.customer_credit):round2(Number(field.total)-customerBalance);
  } else if(invoice.payment_type==='cash' && postedInvoiceStatuses.includes(invoice.status)) {
    // Historical cash awaiting deposit is also excluded from customer debt.
    customerBalance=0; customerPaid=round2(invoice.total);
  }
  // This is the invoice's already linked source, never a company-wide lookup.
  // Do not expose another customer's receipt if a historical link is corrupt.
  if(!source&&invoice.sales_order_id)source=await stores.SalesOrder.get(invoice.sales_order_id);
  if(source&&(source.customer_id!==invoice.customer_id||source.invoice_id&&source.invoice_id!==invoice.id))throw Error('The linked source sale needs reconciliation before viewing its receipt details.');
  const sourceProof = reviewableSaleSlips(source, reviewer, invoice);
  const receipt={recorded_at:saleReadMetadata(invoice).recorded_at,receipt_reference:invoice.receipt_reference||source?.receipt_reference||'',salesperson_name:invoice.salesperson_name||source?.salesperson_name||source?.commercial_name||'',recorded_by_name:invoice.recorded_by_name||source?.recorded_by_name||source?.sales_supply_recorded_by_name||''};
  const replacements=Array.isArray(source?.stock_replacements)?source.stock_replacements.map(row=>pick(row,'product_id product_name quantity unit reason expiry_date lot_number')):undefined;
  const [productRows,correction]=await Promise.all([
    recordsByIds(stores.Product,lines.map(line=>line.product_id)),
    original?null:invoiceVatDocument(stores,invoice,lines,journal),
  ]);
  const products=new Map(productRows.map(product=>[product.id,product]));
  const company=invoice.invoice_document?.company || invoiceCompany(settings[0]);
  const options={...invoiceDefaults(customer,company),...invoice.invoice_document?.options};
  const accountingVerified=journal?.status==='posted' && !journal.reversed_by_journal && journal.source_document_id===(invoice.field_sale_id || invoice.id) && journal.source_document_type===(invoice.field_sale_id?'FieldSale':'Invoice');
  return {
    replacements,
    ...(sourceProof?.length ? {sale_slip_photos: sourceProof} : {}),
    invoice:{...receipt,...pick(invoice,'id sale_reversal price_includes_vat invoice_number customer_id customer_name location_name bill_to_location_name invoice_date due_date payment_type status subtotal tax_total total amount_paid balance sales_order_id field_sale_id source_number'),...(correction?{subtotal:correction.subtotal,tax_total:correction.taxTotal}:{}),customer_balance:customerBalance,customer_paid:customerPaid},
    lines:lines.map(line=>({...pick(line,'id product_id product_name quantity unit unit_price discount_amount tax_rate tax_amount total price_includes_vat'),...(correction?{tax_rate:STANDARD_VAT_RATE,tax_amount:correction.taxes.get(line.id)}:{}),image_url:saleProductMetadata(line,products.get(line.product_id)).image_url})),
    company,options,accounting_verified:Boolean(accountingVerified),has_letterhead_snapshot:Boolean(invoice.invoice_document?.company),revision:Number(invoice.document_revision || 0),customer_defaults:customer?.invoice_defaults || null,
    ...(correction?{vat_correction:correction.reference}:{}),
    ...(original&&invoice.invoice_vat_correction?{original_vat_document:true}:{}),
  };
}
async function workspace(stores,role) {
  const [invoices,orders,fields,customers,settings]=await Promise.all([readRecords(stores.Invoice),role==='cashier'?[]:readRecords(stores.SalesOrder,{status:{$in:['draft','confirmed','ready','delivered','dispatched','partially_delivered']}}),readRecords(stores.FieldSale,{status:'approved_posted'}),role==='cashier'?[]:readRecords(stores.Customer),readRecords(stores.CompanySettings)]);
  const active=invoices.filter(issued),orderIds=new Set(active.map(i=>i.sales_order_id).filter(Boolean)),fieldIds=new Set(active.map(i=>i.field_sale_id).filter(Boolean));
  const journals=new Map((await recordsByIds(stores.JournalEntry,[...fields,...invoices].map(f=>f.journal_id))).map(j=>[j.id,j]));
  const eligibleFields=fields.filter(f=>{const j=journals.get(f.journal_id);return f.supply_kind!=='exchange'&&!f.sale_reversal&&!fieldIds.has(f.id)&&j?.status==='posted'&&j.source_document_id===f.id&&j.source_document_type==='FieldSale';});
  return {permissions:{can_create:role!=='cashier'},company:invoiceCompany(settings[0]),customers:customers.map(c=>pick(c,'id business_name address town tax_id email is_active payment_terms_days financial_centralization_mode invoice_defaults')),
    invoices:invoices.filter(i=>!isOpeningRecord(i)).map(i=>{const j=journals.get(i.journal_id);return {...pick(i,'id invoice_number customer_id customer_name invoice_date due_date total balance amount_paid status payment_type sales_order_id field_sale_id source_number'),accounting_verified:j?.status==='posted'&&j.source_document_id===(i.field_sale_id || i.id)&&j.source_document_type===(i.field_sale_id?'FieldSale':'Invoice'),customer_balance:i.field_sale_id?round2(fields.find(f=>f.id===i.field_sale_id)?.amount_due ?? i.balance):i.payment_type==='cash'?0:round2(i.balance)};}).sort((a,b)=>String(b.invoice_date).localeCompare(String(a.invoice_date)) || String(b.invoice_number).localeCompare(String(a.invoice_number))),
    sources:role==='cashier'?[]:[...orders.filter(o=>o.supply_kind!=='exchange'&&!orderIds.has(o.id)).map(o=>({...pick(o,'id customer_id customer_name total payment_type location_id location_name payment_terms_days'),type:'order',number:o.order_number,date:o.order_date})),...eligibleFields.map(f=>({...pick(f,'id customer_id customer_name total payment_type location_id location_name payment_terms_days'),type:'field',number:f.sale_number,date:f.transaction_date}))]};
}
async function uniqueNumber(svc) {
  // Imported settings may lag behind existing invoice numbers. Advance over
  // collisions rather than silently reusing a customer's legal document number.
  for(let attempt=0;attempt<100;attempt++) { const number=await nextSequence(svc,'next_invoice_number','INV',5); if(!(await readRecords(svc.entities.Invoice,{invoice_number:number})).length)return number; }
  throw Error('Reconcile the next invoice number in company settings.');
}
async function billing(stores,source,customer,options) {
  const mode=customer.financial_centralization_mode || 'centralized';
  const [points,location,branch]=await Promise.all([salesDeliveryPoints(stores,customer.id),source.location_id?stores.CustomerLocation.get(source.location_id):null,source.location_id?stores.Customer.get(source.location_id):null]);
  // An invoice can follow a posted delivery after its outlet is archived. Keep
  // that source's destination, with ownership checked, instead of choosing a new one.
  const original=location?.customer_id===customer.id?location:branch?.parent_id===customer.id?{...branch,name:branch.business_name}:null;
  const delivery=original?{...original,name:source.location_name||original.name}:null;
  const billTo=mode==='decentralized'?delivery:points.find(p=>p.kind==='location'&&p.is_headquarters);
  return {billing_mode:mode,bill_to_location_id:billTo?.id || '',bill_to_location_name:billTo?.name || '',options:options || {...invoiceDefaults(customer),...(billTo?{bill_to_address:[billTo.address,billTo.town].filter(Boolean).join(', ') || invoiceDefaults(customer).bill_to_address}: {})}};
}
async function saveClientDefaults(stores,customerId,options) {
  await stores.Customer.update(customerId,{invoice_defaults:pick(options,'terms payment_instructions footer layout accent')});
}
export async function invoiceAction(client,user,body,{ownIssuedStock=false}={}) {
  const allowed=ownIssuedStock?STOCK_RECIPIENT_ROLES:body.action==='saveInvoiceCompany'?['admin']:CASHIER_INVOICE_ACTIONS.includes(body.action)?['admin','employee','cashier']:['admin','employee'];
  const {role,employee}=await requireStaff(client,user,allowed,'customer invoicing');
  if(body.action==='createSalesInvoice'&&principalRole(user,employee)==='hotesse')throw Object.assign(Error('Hotesses cannot record customer sales.'),{status:403});
  if(role!=='admin' && employee?.status!=='active')throw Error('An active sales staff account is required.');
  const centralPolicy=ownIssuedStock||body.action==='createSalesInvoice'&&body.sourceType==='order'?await centralizedInventoryPolicy(client.asServiceRole.entities):null;
  const feature=user[FEATURE_AUTHORITY]?.module;
  if(ownIssuedStock){
    if(!eligibleStockRecipient(employee)||body.action!=='createSalesInvoice'||body.sourceType!=='order')throw Error('Only your issued-stock sale can be invoiced here.');
    const order=await client.asServiceRole.entities.SalesOrder.get(body.sourceId);
    const run=order?.dispatch_id?await client.asServiceRole.entities.Dispatch.get(order.dispatch_id):null;
    const central=order?.sales_supply_centralized_inventory;
    const centralOwn=centralPolicy&&principalRole(user,employee)!=='driver'&&order?.sales_supply_source==='company'&&!order.dispatch_id&&central?.policy===centralPolicy.policy&&central.activation_id===centralPolicy.activation_id&&central.employee_id===order.salesperson_id&&central.recorded_by===user.id;
    if(!order||order.sales_supply_recorded_by!==user.id||(!centralOwn&&(order.salesperson_id!==employee.id||run?.salesperson_id!==employee.id)))throw Error('Only your own checked sale can be invoiced here.');
  }
  else client.auth.assertModule?.(CASHIER_INVOICE_ACTIONS.includes(body.action)&&['accounting','cashier'].includes(feature)?feature:role==='cashier'?'cashier':'sales');
  const svc=client.asServiceRole,s=svc.entities;
  if(body.action==='invoiceWorkspace')return workspace(s,feature&&feature!=='sales'?'cashier':role);
  if(body.action==='invoiceDetail')return loadInvoiceDocument(s,body.invoiceId,undefined,{original:body.version==='original',reviewer:{user,employee}});
  if(body.action==='invoiceSource') {
    if(!['order','field'].includes(body.sourceType))throw Error('Choose an invoice source.');
    const source=await s[body.sourceType==='order'?'SalesOrder':'FieldSale'].get(body.sourceId);if(!source)throw Error('Source sale not found.');if(source.supply_kind==='exchange')throw Error('An exchange has no sales invoice. Open its replacement records.');if(source.sale_reversal)throw Error('This sale was reversed. Record a new sale for the corrected transaction.');
    const [customer,settings,lines]=await Promise.all([s.Customer.get(source.customer_id),readRecords(s.CompanySettings),readRecords(s[body.sourceType==='order'?'SalesOrderLine':'FieldSaleLine'],{[body.sourceType==='order'?'order_id':'field_sale_id']:source.id})]);
    if(!customer)throw Error('The billing customer is missing.');
    const company=invoiceCompany(settings[0]),defaults=invoiceDefaults(customer,company),billTo=await billing(s,source,customer);
    const options={...defaults,bill_to_address:billTo.options.bill_to_address || defaults.bill_to_address};
    const invoiceDate=body.sourceType==='field'?source.transaction_date:today(),terms=Number(source.payment_terms_days ?? customer.payment_terms_days ?? 0);
    const cashOptions=body.sourceType==='order'&&source.payment_type==='cash'?await cashSaleOptions(s):{};
    const quote=body.sourceType==='order'?orderInvoiceQuote(source,lines):null;
    return {...cashOptions,options,invoiceDate,dueDate:body.sourceType==='field'&&source.due_date?source.due_date:addDays(invoiceDate,terms),company,
      source:{...pick(source,'id price_includes_vat customer_id customer_name total subtotal tax_total payment_type dispatch_id warehouse_name'),...(quote?{price_includes_vat:quote.priceIncludesVat,subtotal:quote.subtotal,tax_total:quote.tax,receipt_file_uris:reviewableSaleSlips(source,{user,employee})||[]}:{})},
      lines:quote?.lines||fieldInvoiceLines(source,lines),
    };
  }
  if(body.action==='saveInvoiceCompany') {
    const settings=(await readRecords(s.CompanySettings))[0]; if(!settings)throw Error('Company settings are missing.');
    const data={};for(const key of INVOICE_COMPANY_FIELDS){if(typeof body.company?.[key]!=='string' || body.company[key].length>4000)throw Error('Enter valid company letterhead details.');data[key]=body.company[key].trim();}
    if(!data.company_name)throw Error('Enter the registered company name.');
    if(data.logo_url && !safeInvoiceLogo(data.logo_url))throw Error('Use an http or https company logo URL.');
    if(data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))throw Error('Enter a valid company email.');
    await s.CompanySettings.update(settings.id,{...data,company_profile_revision:Number(settings.company_profile_revision||0)+1});
    await audit(svc,{action:'invoice_letterhead',module:'sales',entityType:'CompanySettings',entityId:settings.id,userId:user.id,description:'Updated company invoice letterhead and default terms'});
    return {company:invoiceCompany(data)};
  }
  const options=cleanInvoiceOptions(body.options);
  if(body.action==='customizeSalesInvoice') {
    const invoice=await s.Invoice.get(body.invoiceId);if(!invoice || !postedInvoiceStatuses.includes(invoice.status))throw Error('Open a posted invoice to customize its document.');
    if(Number(body.revision)!==Number(invoice.document_revision || 0))throw Error('This invoice was edited in another window. Refresh before saving.');
    const due=dateOf(body.dueDate);if(due<invoice.invoice_date)throw Error('The due date must be on or after the invoice date.');
    const settings=(await readRecords(s.CompanySettings))[0];
    await s.Invoice.update(invoice.id,{due_date:due,document_revision:Number(invoice.document_revision || 0)+1,invoice_document:{company:invoice.invoice_document?.company || invoiceCompany(settings),options},document_updated_by:user.id,document_updated_at:new Date().toISOString()});
    if(invoice.field_sale_id)await s.FieldSale.update(invoice.field_sale_id,{due_date:due});
    if(body.saveCustomerDefaults)await saveClientDefaults(s,invoice.customer_id,options);
    await audit(svc,{action:'customize_invoice',module:'sales',entityType:'Invoice',entityId:invoice.id,userId:user.id,description:'Updated presentation and terms for '+invoice.invoice_number});
    return loadInvoiceDocument(s,invoice.id,undefined,{reviewer:{user,employee}});
  }
  if(body.action!=='createSalesInvoice')throw Error('Unknown invoice action.');
  if(!['order','field'].includes(body.sourceType) || !body.sourceId)throw Error('Choose an existing order or posted Commercial supply.');
  // The source is the retry key. One legal invoice per source, even after an
  // unknown network outcome or simultaneous clicks from different windows.
  const sourceField=body.sourceType==='order'?'sales_order_id':'field_sale_id';
  const depositTo=cashDestinationId(body.treasuryAccountId);
  const previous=(await readRecords(s.Invoice,{[sourceField]:body.sourceId})).find(i=>issued(i)||i.sale_reversal);
  if(previous){
    if(depositTo&&depositTo!==previous.cash_sale_settlement?.treasury_account_id)throw Error('This invoice was already issued. Review its recorded payment before making any correction.');
    if(body.receiptFileUris?.length && !sameSaleSlipPhotos(body.receiptFileUris,previous.receipt_file_uris))
      throw Error('This invoice already has its original sales evidence. Open the recorded invoice.');
    return {...await loadInvoiceDocument(s,previous.id),reused:true};
  }
  const source=await s[body.sourceType==='order'?'SalesOrder':'FieldSale'].get(body.sourceId);if(!source)throw Error('Source sale not found.');if(source.supply_kind==='exchange')throw Error('An exchange has no sales invoice. Open its replacement records.');if(source.sale_reversal)throw Error('This sale was reversed. Record a new sale for the corrected transaction.');
  if(depositTo&&(body.sourceType!=='order'||source.payment_type!=='cash'))throw Error('Only cash sales use a deposit account.');
  if(centralPolicy&&body.sourceType==='order'){
    const marker=source.sales_supply_centralized_inventory;
    if(source.sales_supply_source!=='company'||source.dispatch_id||source.warehouse_id||marker?.policy!==centralPolicy.policy||marker.activation_id!==centralPolicy.activation_id||marker.employee_id!==source.salesperson_id||marker.recorded_by!==source.sales_supply_recorded_by)throw Error('Record this order through the centralized sales form before issuing stock.');
    await assertCentralInventory(s,body.invoiceDate);
  }
  const customer=await s.Customer.get(source.customer_id);if(!customer)throw Error('The billing customer is missing.');
  const invoiceDate=dateOf(body.invoiceDate),sourceDate=source.order_date || source.transaction_date,due=dateOf(body.dueDate);
  if(invoiceDate>today() || invoiceDate<sourceDate || due<invoiceDate)throw Error('Choose an invoice date from the sale date through today, and a due date on or after it.');
  const destination=body.sourceType==='order'&&source.payment_type==='cash'?await cashSaleDestination(s,depositTo):null;
  const photos=body.sourceType==='order'?saleSlipPhotos(body.receiptFileUris??source.receipt_file_uris):source.receipt_file_uris;
  if(body.sourceType==='field' && body.receiptFileUris?.length && !sameSaleSlipPhotos(body.receiptFileUris,photos))
    throw Error('This invoice uses the receipt photos from the recorded field sale.');
  const company=invoiceCompany((await readRecords(s.CompanySettings))[0]);if(!company.company_name)throw Error('Set up the company letterhead before issuing invoices.');
  const billTo=await billing(s,source,customer,options),number=await uniqueNumber(svc);
  let invoice,lines;
  const base={receipt_reference:source.receipt_reference||'',price_includes_vat:source.price_includes_vat===true,invoice_number:number,customer_id:customer.id,customer_name:customer.business_name,location_id:source.location_id || '',location_name:source.location_name || '',billing_mode:billTo.billing_mode,bill_to_location_id:billTo.bill_to_location_id,bill_to_location_name:billTo.bill_to_location_name,invoice_date:invoiceDate,due_date:due,invoice_document:{company,options},document_revision:1,document_created_by:user.id,source_number:source.order_number || source.sale_number,
    ...(body.sourceType==='order'?{sales_supply_acquisition_agent_id:Object.hasOwn(source,'sales_supply_acquisition_agent_id')?source.sales_supply_acquisition_agent_id:customer.acquired_by_id||customer.registered_employee_id||'',sales_supply_registration_user_id:Object.hasOwn(source,'sales_supply_registration_user_id')?source.sales_supply_registration_user_id:customer.registered_by_id||'',...(source.sales_supply_centralized_inventory?{sales_supply_centralized_inventory:source.sales_supply_centralized_inventory}:{})}:{})};
  if(body.sourceType==='field') {
    if(Array.isArray(photos)&&photos.length)base.receipt_file_uris=photos;
    if(source.sale_slip_policy===SALE_SLIP_POLICY)base.sale_slip_policy=SALE_SLIP_POLICY;
    if(source.status!=='approved_posted')throw Error('Generate a supply invoice only after the sale is posted.');
    await sourceJournal(s,source,'FieldSale');
    const sourceLines=await readRecords(s.FieldSaleLine,{field_sale_id:source.id});
    lines=fieldInvoiceLines(source,sourceLines).map((line,index)=>({...line,unit_cost:Number(sourceLines[index].unit_cost || 0),cogs_total:round2(sourceLines[index].line_cost)}));
    const balance=round2(safeNumber(source.amount_due,'supply balance'));
    invoice=await s.Invoice.create({...base,field_sale_id:source.id,accounting_source:'field_sale',subtotal:round2(source.subtotal),tax_total:round2(source.tax_total),total:round2(source.total),amount_paid:round2(Number(source.total)-balance),balance,status:balance===0?'paid':balance<round2(source.total)?'partially_paid':'posted',payment_type:balance>0?'credit':'cash',journal_id:source.journal_id});
    await s.FieldSale.update(source.id,{invoice_id:invoice.id,invoice_number:number,due_date:due});
  } else {
    if(!['draft','confirmed','ready','delivered','dispatched','partially_delivered'].includes(source.status))throw Error('This sales order cannot be invoiced.');
    // Historical deliveries are not guessed: issuing again would take stock
    // twice. A recorded delivery needs a documented invoice reconciliation.
    const past=await readRecords(s.StockMovement,{document_id:source.id,status:'approved'});
    if(past.some(m=>Number(m.quantity)>0 && m.source_warehouse_id && !m.destination_warehouse_id))throw Error('This order already has goods issued. Reconcile its delivery before invoicing to avoid issuing stock twice.');
    const sourceContext=await salesStockSource(svc,{sourceType:source.dispatch_id?'issued':source.sales_supply_source==='company'?'company':'warehouse',dispatchId:source.dispatch_id||'',warehouseId:source.warehouse_id},invoiceDate);
    const sourceLines=await readRecords(s.SalesOrderLine,{order_id:source.id});
    const quote=orderInvoiceQuote(source,sourceLines),{subtotal,tax,total}=quote;
    const products=new Map((await recordsByIds(s.Product,quote.lines.map(l=>l.product_id))).map(p=>[p.id,p]));
    lines=quote.lines.map(line=>{
      const p=products.get(line.product_id);if(!p || p.is_active===false || !finishedProduct(p))throw Error('Choose active finished products.');
      if(line.unit && line.unit!==stockUnit(p))throw Error('Review the order unit of measure for '+p.name+' before invoicing.');
      return {...line,product_name:p.name,unit:stockUnit(p)};
    });
    if(sourceContext.dispatch_id)await assertRunSupplyStock(svc,sourceContext,lines,invoiceDate);
    const cash=source.payment_type==='cash';
    const sellerId=source.sales_supply_recorded_at?source.salesperson_id:sourceContext.salesperson_id||source.salesperson_id||'',sellerName=source.sales_supply_recorded_at?source.salesperson_name:sourceContext.salesperson_name||source.salesperson_name||'';
    const originalOwnerId=sameSaleSlipPhotos(photos,source.receipt_file_uris) && (source.sales_supply_recorded_by || source.recorded_by);
    base.receipt_file_uris=await client.claimSaleSlipPhotos(photos,{sourceType:'SalesOrder',sourceId:source.id,employeeId:sellerId,...(originalOwnerId && {originalOwnerId})});
    base.sale_slip_policy=SALE_SLIP_POLICY;
    invoice=await s.Invoice.create({...base,price_includes_vat:quote.priceIncludesVat,sales_order_id:source.id,accounting_source:'sales_order',subtotal,tax_total:tax,total,amount_paid:0,balance:total,status:'posted',payment_type:cash?'cash':'credit',cash_deposited:false,warehouse_id:sourceContext.stock_warehouse_id,dispatch_id:sourceContext.dispatch_id,salesperson_id:sellerId,salesperson_name:sellerName,stock_holder_id:sourceContext.salesperson_id||'',stock_holder_name:sourceContext.salesperson_name||'',recorded_by:user.id});
    let cogs=0;
    for(const l of lines){const result=await stockIssue(svc,{productId:l.product_id,productName:l.product_name,warehouseId:sourceContext.stock_warehouse_id,warehouseIds:sourceContext.stock_warehouse_ids,quantity:l.quantity,movementType:'customer_delivery',documentType:'SalesOrder',documentId:source.id,movementDate:invoiceDate,reason:customer.business_name,saleableOnly:true,dispatchId:sourceContext.dispatch_id || undefined});l.cogs_total=result.totalValue;l.unit_cost=result.totalValue/l.quantity;cogs=round2(cogs+result.totalValue);}
    const debit=destination?.gl||await getRuleAccount(svc,'customer_receivable');
    const itemLines=await saleItemPostings(s,lines,{netTotal:subtotal,costTotal:cogs,fallback:field=>getRuleAccount(svc,{revenue_account_id:'sales_revenue',cogs_account_id:'direct_material_cogs',inventory_account_id:'finished_goods_inventory'}[field])});
    const plan=[{account_id:debit.id,debit:total,credit:0,party_type:'customer',party_id:customer.id},...itemLines];
    if(tax){const account=await getRuleAccount(svc,'tax_payable');plan.push({account_id:account.id,account_number:account.account_number,account_name:account.account_name,debit:0,credit:tax});}
    for(const l of plan){const account=await s.Account.get(l.account_id);if(!account || account.is_active===false || account.is_posting===false)throw Error('Configure active posting accounts before invoicing.');}
    const {journal}=await postJournal(svc,{entryDate:invoiceDate,description:`Invoice ${number} — ${customer.business_name}`,sourceModule:'sales',sourceDocumentType:'Invoice',sourceDocumentId:invoice.id,userId:user.id,lines:plan});
    const settlement=destination?await recordCashSaleReceipt(s,{destination,journal,document:invoice,date:invoiceDate,amount:total,actor:user.id,reference:source.receipt_reference,documentNumber:number}):null;
    invoice=await s.Invoice.update(invoice.id,{journal_id:journal.id,...(settlement?{
      status:'paid',amount_paid:total,balance:0,cash_deposited:true,cash_sale_settlement:settlement,
      deposit_journal_id:journal.id,deposit_treasury_account_id:destination.account.id,deposit_treasury_account_name:destination.account.name,
      deposited_by:user.id,deposited_at:new Date().toISOString(),
    }:{})});
    if(!cash)await s.Customer.update(customer.id,{balance:round2(Number(customer.balance || 0)+total)});
    await s.SalesOrder.update(source.id,{status:'invoiced',invoice_id:invoice.id,receipt_file_uris:base.receipt_file_uris,sale_slip_policy:SALE_SLIP_POLICY,amount_collected:cash?total:0,amount_due:cash?0:total,...(source.sales_supply_recorded_at?{sales_supply_journal_id:journal.id}:{}),...(sourceContext.dispatch_id?{salesperson_id:sellerId,salesperson_name:sellerName,driver_id:sourceContext.driver_id,driver_name:sourceContext.driver_name,vehicle_id:sourceContext.vehicle_id,vehicle_name:sourceContext.vehicle_name}: {})});
  }
  if(!lines.length || lines.some(l=>!Number.isFinite(l.quantity) || l.quantity<=0 || !Number.isFinite(l.total) || !Number.isFinite(l.discount_amount) || l.discount_amount<0 || !Number.isFinite(l.unit_price) || l.unit_price<0 || l.tax_amount<0) || round2(lines.reduce((sum,l)=>sum+l.total,0))!==round2(invoice.total) || round2(lines.reduce((sum,l)=>sum+l.tax_amount,0))!==round2(invoice.tax_total))throw Error('Invoice lines do not reconcile to the source sale.');
  await s.InvoiceLine.bulkCreate(lines.map(l=>({...l,invoice_id:invoice.id})));
  if(body.saveCustomerDefaults)await saveClientDefaults(s,customer.id,options);
  await audit(svc,{action:'create_invoice',module:'sales',entityType:'Invoice',entityId:invoice.id,userId:user.id,description:`Issued ${number} for ${source.order_number || source.sale_number}${body.sourceType==='field'?'; original supply accounting retained':''}`});
  return loadInvoiceDocument(s,invoice.id);
}

export { addDays as invoiceDueDate };
