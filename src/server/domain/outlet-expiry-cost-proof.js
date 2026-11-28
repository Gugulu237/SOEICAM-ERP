import { readRecords } from './commercial-workspace.js';
import { openingSaleCostBasis, OPENING_COST_MARKER } from './opening-cost-basis.js';
import { resolveAccountConsolidations } from '../../lib/account-consolidation.js';
import { checkedJournalLines, journalCents, journalPayload } from './journal-validation.js';

class Unproved extends Error {}
function check(condition) { if (!condition) throw new Unproved(); }
const milli = v => {const raw=Number(v)*1000, n=Math.round(raw);check(n>0 && Number.isSafeInteger(n) && Math.abs(raw-n)<0.00001);return n;};
const cents = v => {check(v!==null && v!==undefined);try{return journalCents(v);}catch{throw new Unproved();}};
function index(rows,key) {
  const result=new Map();for(const row of rows){const k=row[key];if(!result.has(k))result.set(k,[]);result.get(k).push(row);}return result;
}
async function fetchBy(store,key,values,scope={}) {
  const ids=[...new Set(values.filter(Boolean))], rows=[];
  for(let i=0;i<ids.length;i+=100)rows.push(...await readRecords(store,{...scope,[key]:{$in:ids.slice(i,i+100)}}));
  return rows;
}
function totalByProduct(rows,costField) {
  const map=new Map(), ids=new Set();
  for(const row of rows){
    check(row.id && !ids.has(row.id) && row.product_id);ids.add(row.id);
    const [qty,value]=map.get(row.product_id)||[0,0];map.set(row.product_id,[qty+milli(row.quantity),value+cents(row[costField])]);
  }
  return map;
}
function posted(journal, lines) {
  check(journal?.status==='posted' && !journal.reversed_by_journal && !journal.reversal_of && lines.length &&
    lines.every(row=>row.journal_id===journal.id && (!row.status||row.status==='posted')));
  let checked;try{checked=checkedJournalLines(lines);}catch{throw new Unproved();}
  check(cents(journal.total_debit)===cents(checked.debit) && cents(journal.total_credit)===cents(checked.credit));
  if(journal.posting_payload)check(journal.posting_payload===journalPayload({entryDate:journal.entry_date,description:journal.description,sourceModule:journal.source_module,sourceDocumentType:journal.source_document_type,lines:checked.lines}));
}
function costAccounts(accounts,lines,issues) {
  const debits=new Map();let debit=0,credit=0;
  for(const line of lines){
    const account=accounts.byId.get(line.account_id);check(account);
    if(account.account_type==='cogs'||line.description==='Cost of goods sold'){
      const id=accounts.canonicalId(account.id),active=accounts.byId.get(id);
      check(line.description==='Cost of goods sold' && active.account_type==='cogs' && active.normal_balance==='debit' &&
        active.is_posting!==false && active.is_active!==false && !active.is_treasury && (active.currency||'XAF')==='XAF' && !Number(line.credit));
      const amount=cents(line.debit);debit+=amount;debits.set(id,(debits.get(id)||0)+amount);
    }else if(line.description==='Inventory released'){
      check(account.account_type==='asset' && !account.is_treasury && !Number(line.debit));credit+=cents(line.credit);
    }
  }
  check(debits.size && debit>0 && debit===credit && debit===issues.reduce((n,r)=>n+cents(r.total_value),0));
  const amounts=totalByProduct(issues,'total_value'), assigned=new Map();
  if(debits.size===1){for(const [id,[,value]] of amounts)if(value)assigned.set(id,[...debits.keys()][0]);return assigned;}
  // The posting engine groups each SKU in a single COGS GL. Assign only
  // where the recorded subtotals prove the assignment uniquely. Limit the
  // search; an ambiguous/complex journal stays available for human review.
  const products=[...amounts].filter(([,v])=>v[1]>0).sort((a,b)=>b[1][1]-a[1][1]);
  if(products.length>16)return assigned;
  let visits=0,solutions=0;const choice=[];
  function match(i){
    if(++visits>20000)return;
    if(i===products.length){
      solutions++;products.forEach(([id],k)=>assigned.set(id,solutions===1||assigned.get(id)===choice[k]?choice[k]:null));return;
    }
    for(const [gl,rest] of debits){
      const value=products[i][1][1];if(value>rest)continue;
      choice[i]=gl;debits.set(gl,rest-value);match(i+1);debits.set(gl,rest);if(visits>20000)break;
    }
  }
  match(0);return visits>20000?new Map():assigned;
}

// Never substitute today's recipe cost, selling price, or product GL for an
// undocumented historic sale. An unknown layer remains on the shelf so its
// quantity cannot accidentally be attributed to a later, documented sale.
export async function loadOutletExpiryCostLayers(stores,deliveries) {
  const result=new Map();
  if(!deliveries.length)return result;
  const orderIds=deliveries.filter(r=>r.document_type==='SalesOrder').map(r=>r.document_id);
  const fieldIds=deliveries.filter(r=>r.document_type==='FieldSale').map(r=>r.document_id);
  const [orders,sales,invoices,fieldLines,movements,accountRows,rounding]=await Promise.all([
    fetchBy(stores.SalesOrder,'id',orderIds),fetchBy(stores.FieldSale,'id',fieldIds),
    fetchBy(stores.Invoice,'sales_order_id',orderIds),fetchBy(stores.FieldSaleLine,'field_sale_id',fieldIds),
    fetchBy(stores.StockMovement,'document_id',[...orderIds,...fieldIds]),readRecords(stores.Account),
    fetchBy(stores.StockMovement,'product_id',deliveries.flatMap(d=>d.lines.map(r=>r.product_id)),{document_type:'DegustationRoundingCorrection',status:'approved'}),
  ]);
  const correctedIssues=new Set(rounding.flatMap(row=>row.rounding_issue_ids||[]));
  const accounts=resolveAccountConsolidations(accountRows), srcIds=[...invoices.map(r=>r.id),...fieldIds];
  const [journalRows,invoiceRows]=await Promise.all([fetchBy(stores.JournalEntry,'source_document_id',srcIds),fetchBy(stores.InvoiceLine,'invoice_id',invoices.map(r=>r.id))]);
  const journalLines=index(await fetchBy(stores.JournalLine,'journal_id',journalRows.filter(r=>['sales','field_sales'].includes(r.source_module)).map(r=>r.id)),'journal_id');
  const byJournalSource=index(journalRows,'source_document_id'),byOrder=index(orders,'id'),bySale=index(sales,'id'),byInvoice=index(invoices,'sales_order_id');
  const byMove=index(movements,'document_id'),byInvoiceLine=index(invoiceRows,'invoice_id'),byFieldLine=index(fieldLines,'field_sale_id');
  for(const delivery of deliveries) {
    let verified=[];
    try{
      const order=delivery.document_type==='SalesOrder',id=delivery.document_id;
      check(order||delivery.document_type==='FieldSale');
      const sale=(order?byOrder:bySale).get(id)?.[0], invoice=order&&byInvoice.get(id)?.find(i=>i.id===sale?.invoice_id);
      check(sale && !sale.sale_reversal && !delivery.replacement);
      if(order)check(invoice && invoice.sales_order_id===id && !invoice.sale_reversal && ['posted','partially_paid','paid','overdue'].includes(invoice.status));
      else check(sale.status==='approved_posted' && sale.stock_moved_at);
      const source=order?invoice:sale, date=order?invoice.invoice_date:sale.transaction_date;
      const journals=(byJournalSource.get(source.id)||[]).filter(j=>j.source_module===(order?'sales':'field_sales') && j.source_document_type===(order?'Invoice':'FieldSale') && ['posted','reversed'].includes(j.status));
      check(journals.length===1 && journals[0].id===source.journal_id && journals[0].entry_date===date && date===delivery.date);
      const journal=journals[0],lines=journalLines.get(journal.id)||[];posted(journal,lines);
      const sold=(order?byInvoiceLine:byFieldLine).get(source.id)||[];
      let issues=(byMove.get(id)||[]).filter(m=>m.document_type===delivery.document_type && m.movement_type===(order?'customer_delivery':'field_delivery'));
      const origin=sale.custodian_warehouse_id||sale.stock_warehouse_id||sale.vehicle_warehouse_id;
      check(issues.length && issues.every(m=>m.status==='approved' && m.source_warehouse_id && !m.destination_warehouse_id && m.movement_date===date &&
        (!m.qc_status||m.qc_status==='approved') && (order || (m.source_warehouse_id===origin && (!sale.dispatch_id||m.dispatch_id===sale.dispatch_id)))));
      const actual=totalByProduct(issues,'total_value'), expected=totalByProduct(sold,order?'cogs_total':'line_cost');
      check(actual.size===expected.size && [...expected].every(([p,[q,v]])=>actual.get(p)?.[0]===q && actual.get(p)?.[1]===v));
      if(!order)check(issues.reduce((n,r)=>n+cents(r.total_value),0)===cents(sale.cost_of_goods));
      let mapped=costAccounts(accounts,lines,issues), basisJournal='';
      if(order && [sale,invoice,journal,...issues].some(r=>Object.hasOwn(r,OPENING_COST_MARKER))){
        let basis;try{basis=await openingSaleCostBasis(stores,{invoice,order:sale,journal,invoiceLines:sold,issues,originalLines:lines,accounts:accountRows});}
        catch(e){if(e?.message?.startsWith('Reconcile the confirmed opening-stock'))throw new Unproved();throw e;}
        check(basis);issues=basis.issues;mapped=costAccounts(accounts,[...basis.effectiveCogsLines,...basis.effectiveInventoryLines],issues);basisJournal=basis.proof.correctionJournal.id;
      }
      verified=issues.map(m=>({movement_id:m.id,source_type:delivery.document_type,source_id:id,journal_id:journal.id,cogs_account_id:correctedIssues.has(m.id)?'':mapped.get(m.product_id)||'',
        basis_journal_id:basisJournal,product_id:m.product_id,lot_number:m.lot_number||'',expiry_date:m.expiry_date||'',date,quantity:Number(m.quantity),total_value:Number(m.total_value)}));
    }catch(e){if(!(e instanceof Unproved))throw e;}
    for(const line of delivery.lines){
      const layers=verified.filter(r=>r.product_id===line.product_id && r.lot_number===(line.lot_number||'') && r.expiry_date===(line.expiry_date||''));
      const exact=layers.length && layers.reduce((n,r)=>n+milli(r.quantity),0)===milli(line.quantity);
      const rows=exact?layers:[{product_id:line.product_id,source_type:delivery.document_type,source_id:delivery.document_id,movement_id:'',journal_id:'',cogs_account_id:'',
        lot_number:line.lot_number||'',expiry_date:line.expiry_date||'',date:delivery.date,quantity:line.quantity,total_value:null}];
      if(!result.has(line.product_id))result.set(line.product_id,[]);result.get(line.product_id).push(...rows);
    }
  }
  return result;
}
