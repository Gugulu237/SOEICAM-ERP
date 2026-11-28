import { readRecords, rowsByIds } from './commercial-workspace.js';
import { businessDate } from '../../lib/business-date.js';
import { isDeepStrictEqual } from 'node:util';
import { openingSaleCostBasis, OPENING_COST_MARKER } from './opening-cost-basis.js';
import { resolveAccountConsolidations } from '../../lib/account-consolidation.js';
import { checkedJournalLines, journalCents, journalPayload } from './journal-validation.js';
import { loadReplacementLayers } from './outlet-expiry-replacement-proof.js';

class Unproved extends Error {}
function check(condition) { if (!condition) throw new Unproved(); }
const milli = v => {const raw=Number(v)*1000, n=Math.round(raw);check(n>0 && Number.isSafeInteger(n) && Math.abs(raw-n)<0.00001);return n;};
const cents = v => {check(v!==null && v!==undefined);try{return journalCents(v);}catch{throw new Unproved();}};
function index(rows,key) {
  const result=new Map();for(const row of rows){const k=row[key];if(!result.has(k))result.set(k,[]);result.get(k).push(row);}return result;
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
  check(journal?.status==='posted' && !journal.reversed_by_journal && !journal.reversal_of);
  checkLedgerLines(journal,lines);
}
function checkLedgerLines(journal,lines) {
  check(lines.length && new Set(lines.map(l=>l.id)).size===lines.length &&
    lines.every(row=>row.id && row.journal_id===journal.id && (!row.status || row.status==='posted' || journal.status==='reversed' && row.status==='reversed')));
  let checked;try{checked=checkedJournalLines(lines);}catch{throw new Unproved();}
  check(cents(journal.total_debit)===cents(checked.debit) && cents(journal.total_credit)===cents(checked.credit));
  if(journal.posting_payload)check(journal.posting_payload===journalPayload({entryDate:journal.entry_date,description:journal.description,sourceModule:journal.source_module,sourceDocumentType:journal.source_document_type,lines:checked.lines}));
}
function effectiveSaleJournal({invoice,order,headers,reversals,byJournal,edits,issues,asOf}) {
  const marker=invoice.posted_sale_edit,head=headers.find(j=>j.id===invoice.journal_id);
  check(head && head.entry_date===invoice.invoice_date);
  if(!marker && !order.posted_sale_edit && !head.sale_edit_id && !head.previous_journal_id) {
    check(headers.length===1);
    return head;
  }
  check(headers.length===2 && marker?.version===1 && marker.revision===1 && marker.id && isDeepStrictEqual(marker,order.posted_sale_edit) &&
    marker.previous_journal_id && marker.journal_id===head.id && marker.reversal_journal_id && marker.recorded_by &&
    head.sale_edit_id===marker.id && head.previous_journal_id===marker.previous_journal_id && marker.date>=head.entry_date && marker.date<=asOf);
  const audits=edits.get(invoice.id)||[],audit=audits[0];
  check(audits.length===1 && audit.user_id===marker.recorded_by && audit.result?.invoice_id===invoice.id &&
    audit.result.journal_id===head.id && audit.result.reversal_journal_id===marker.reversal_journal_id);
  const prior=headers.find(j=>j.id===marker.previous_journal_id),offsets=reversals.get(marker.previous_journal_id)||[],offset=offsets[0];
  check(prior && prior.id!==head.id && prior.status==='reversed' && !prior.reversal_of && !prior.previous_journal_id &&
    prior.reversed_by_journal===marker.reversal_journal_id && offsets.length===1 && offset.id===marker.reversal_journal_id &&
    offset.status==='posted' && !offset.reversed_by_journal && offset.source_module==='sales' && offset.source_document_type==='PostedSaleEditReversal' &&
    offset.sale_edit_id===marker.id && offset.source_document_id===marker.id && offset.reversal_of===prior.id &&
    offset.entry_date>=prior.entry_date && offset.entry_date<=marker.date);
  const originalLines=byJournal.get(prior.id)||[],offsetLines=byJournal.get(offset.id)||[];
  checkLedgerLines(prior,originalLines); checkLedgerLines(offset,offsetLines);
  // A status flag by itself does not prove the superseded cash posting was
  // reversed. Every original financial leg must have exactly one opposite.
  const legs=(lines,reverse)=>lines.map(line=>JSON.stringify([line.account_id,line.party_type||'',line.party_id||'',
    cents(line[reverse?'credit':'debit']??0),cents(line[reverse?'debit':'credit']??0)])).sort();
  check(isDeepStrictEqual(legs(originalLines,false),legs(offsetLines,true)));
  const snapshots=marker.stock_layers;
  check(Array.isArray(snapshots) && snapshots.length===issues.length && new Set(snapshots.map(m=>m?.id)).size===snapshots.length);
  for(const issue of issues) {
    const saved=snapshots.find(m=>m?.id===issue.id);
    check(saved && sameLot(saved,issue) && milli(saved.quantity)===milli(issue.quantity) && cents(saved.total_value)===cents(issue.total_value) &&
      ['document_type','document_id','movement_type','movement_date','source_warehouse_id','destination_warehouse_id','status'].every(key=>(saved[key]||'')===(issue[key]||'')));
  }
  return head;
}
const roundingType='DegustationRoundingCorrection';
const lotKeys=['product_id','lot_number','expiry_date','qc_status','production_order_id','batch_number'];
const sameLot=(a,b)=>lotKeys.every(key=>(a[key]||(key==='qc_status'?'approved':''))===(b[key]||(key==='qc_status'?'approved':'')));
const onlyId=(ids,id)=>Boolean(id && Array.isArray(ids) && ids.length===1 && ids[0]===id);

// The appropriation writer retains the approved per-lot plan and issues a
// separate signed COGS journal. Both records must still support this return.
async function roundingEvidence(stores,rows,scopedIssues,accounts,asOf) {
  const byIssue=new Map();
  for(const row of rows)for(const id of Array.isArray(row.rounding_issue_ids)?row.rounding_issue_ids:[]){
    if(!byIssue.has(id))byIssue.set(id,[]);
    byIssue.get(id).push(row);
  }
  const result=new Map([...byIssue.keys()].map(id=>[id,null]));
  const candidates=rows.filter(row=>Array.isArray(row.rounding_issue_ids) && row.rounding_issue_ids.some(id=>scopedIssues.has(id)) &&
    row.rounding_issue_ids.every(id=>byIssue.get(id)?.length===1) && row.document_id?.endsWith('-ROUNDING'));
  if(!candidates.length)return result;
  const documents=candidates.map(row=>row.document_id),shared=candidates.filter(row=>row.rounding_issue_ids.length>1);
  const [audits,headers,receipts,peers]=await Promise.all([
    rowsByIds(stores.AuditLog,'id',documents.map(doc=>doc.slice(0,-'-ROUNDING'.length)),{action:'appropriate_reserved_degustation'}),
    rowsByIds(stores.JournalEntry,'source_document_id',documents,{source_document_type:roundingType,source_module:'accounting_corrections'}),
    rowsByIds(stores.StockMovement,'id',candidates.flatMap(row=>row.rounding_receipt_ids||[])),
    rowsByIds(stores.StockMovement,'id',shared.flatMap(row=>row.rounding_issue_ids)),
  ]);
  const byAudit=new Map(audits.map(a=>[a.id+'-ROUNDING',a])),byReceipt=new Map(receipts.map(m=>[m.id,m]));
  const byDocument=index(headers.filter(j=>['posted','reversed'].includes(j.status)),'source_document_id');
  const originals=new Map(),sources=new Map();
  for(const move of peers){
    if(!['SalesOrder','FieldSale'].includes(move.document_type))continue;
    sources.set(JSON.stringify([move.document_type,move.document_id,move.movement_date]),{
      document_type:move.document_type,document_id:move.document_id,date:move.movement_date,lines:[],
    });
  }
  // Some issues from a shared lot were delivered to another sales point.
  // Read their original sale evidence too before accepting any issue's share.
  const [journalRows]=await Promise.all([rowsByIds(stores.JournalLine,'journal_id',headers.map(j=>j.id)),
    readCostLayers(stores,[...sources.values()],asOf,originals)]);
  const byJournal=index(journalRows,'journal_id');
  for(const row of candidates) {
    try {
      const audit=byAudit.get(row.document_id),plan=audit?.accounting_control_degustation_appropriation_preview;
      const saved=audit?.accounting_control_degustation_appropriation_result,round=plan?.legacy_rounding;
      check(row.status==='approved' && row.movement_type==='stock_adjustment' && row.quantity!=null && Number(row.quantity)===0 &&
        row.rounding_value_only===true && row.rounding_policy==='verified-legacy-rounded-unit-cost-v1' && round?.policy===row.rounding_policy);
      check(audit.audit_source==='server_verified' && audit.module==='accounting' && audit.entity_type==='Dispatch' &&
        audit.entity_id===row.dispatch_id && plan.dispatch?.id===row.dispatch_id && saved?.dispatch_id===row.dispatch_id &&
        audit.accounting_control_degustation_appropriation_policy==='legacy-degustation-appropriation-v1' &&
        row.recorded_by && audit.user_id===row.recorded_by && saved.recorded_by===row.recorded_by &&
        saved.rounding_journal_id===row.journal_id && saved.date===row.movement_date && plan.date===saved.date && saved.date<=asOf);
      const headers=byDocument.get(row.document_id)||[],header=headers[0];
      check(headers.length===1 && header.id===row.journal_id && header.entry_date===saved.date && header.posted_by===row.recorded_by && header.posting_payload);
      posted(header,byJournal.get(header.id)||[]);
      let plannedLines;
      try{plannedLines=checkedJournalLines(round.journal_lines).lines;}catch{throw new Unproved();}
      check(header.posting_payload===journalPayload({entryDate:header.entry_date,description:header.description,
        sourceModule:header.source_module,sourceDocumentType:roundingType,lines:plannedLines}));
      const ids=row.rounding_issue_ids;
      const lots=Array.isArray(round.lots)?round.lots.filter(lot=>lot?.issue_movement_ids?.includes(ids[0])):[];
      const lot=lots[0],receipt=byReceipt.get(row.rounding_receipt_ids?.[0]);
      check(lots.length===1 && lot.exhausted===true && isDeepStrictEqual(lot.issue_movement_ids,ids) && onlyId(lot.balance_ids,row.rounding_balance_id) &&
        onlyId(lot.load_movement_ids,receipt?.id) && onlyId(row.rounding_receipt_ids,receipt.id) && sameLot(row,lot) && sameLot(row,receipt));
      const loaded=cents(lot.loaded_value),released=cents(lot.released_value),delta=loaded-released;
      check(delta && delta/100===Number(row.rounding_cogs_change) && Number(lot.cogs_adjustment)===delta/100 && cents(row.total_value)===Math.abs(delta) &&
        cents(row.rounding_source_value)===loaded && cents(row.rounding_released_value)===released && cents(receipt.total_value)===loaded &&
        lot.cogs_account_id===row.rounding_cogs_account_id && lot.inventory_account_id===row.rounding_inventory_account_id);
      const direction=delta>0?'source_warehouse_id':'destination_warehouse_id',affectsOpposite=delta>0?row.destination_warehouse_id:row.source_warehouse_id;
      check(receipt.document_type==='Dispatch' && receipt.document_id===row.dispatch_id && receipt.movement_type==='vehicle_load' && receipt.status==='approved' &&
        receipt.destination_warehouse_id && !receipt.source_warehouse_id && row[direction]===receipt.destination_warehouse_id && !affectsOpposite &&
        milli(receipt.quantity)===milli(lot.loaded_quantity) && milli(lot.loaded_quantity)===milli(lot.released_quantity));
      // The audit ties these two journal legs to the particular lot, including
      // when other lots post opposite amounts in the same correction journal.
      const description='Legacy rounded cost residue: '+lot.product_name+' / '+(lot.lot_number||'-');
      const hasLeg=(accountId,net)=>plannedLines.some(l=>l.description===description && l.account_id===accountId && cents(l.debit)-cents(l.credit)===net);
      check(hasLeg(lot.cogs_account_id,delta) && hasLeg(lot.inventory_account_id,-delta));
      function matchesSource(issue,saleJournal,cogs) {
        return cogs && accounts.canonicalId(lot.cogs_account_id)===cogs && sameLot(issue,lot) &&
          (!issue.dispatch_id || issue.dispatch_id===row.dispatch_id) && issue.source_warehouse_id===receipt.destination_warehouse_id &&
          receipt.movement_date<=issue.movement_date && issue.movement_date<=header.entry_date && Array.isArray(plan.source_journals) && plan.source_journals_verified===true &&
          plan.source_journals.some(j=>j?.id===saleJournal.id && j.source_document_type===saleJournal.source_document_type &&
            j.source_document_id===saleJournal.source_document_id && j.date===saleJournal.entry_date);
      }
      if(ids.length===1){
        result.set(ids[0],{total_value:loaded/100,journal_id:header.id,matches:(m,j,cogs)=>matchesSource(m,j,cogs) &&
          milli(m.quantity)===milli(lot.released_quantity) && cents(m.total_value)===released});
        continue;
      }
      const denominator=BigInt(milli(receipt.quantity)),shares=new Map();
      let totalQuantity=0n,totalValue=0n,totalReleased=0n;
      for(const id of ids){
        const source=originals.get(id);
        check(source && matchesSource(source.issue,source.journal,source.cogs));
        const quantity=BigInt(milli(source.issue.quantity)),numerator=BigInt(loaded)*quantity;
        // Use the loaded lot rate for each issue independently. A half-cent
        // tie or a leftover cent would need an unrecorded allocation decision.
        check((numerator%denominator)*2n!==denominator);
        const share=(numerator*2n+denominator)/(2n*denominator),original=BigInt(cents(source.issue.total_value));
        check(delta>0 ? share>=original : share<=original);
        shares.set(id,Number(share)/100);
        totalQuantity+=quantity;totalValue+=share;totalReleased+=original;
      }
      check(totalQuantity===denominator && totalValue===BigInt(loaded) && totalReleased===BigInt(released) && totalValue-totalReleased===BigInt(delta));
      for(const [id,value] of shares)result.set(id,{total_value:value,journal_id:header.id,matches:matchesSource});
    }catch(error){if(!(error instanceof Unproved))throw error;}
  }
  return result;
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
export function loadOutletExpiryCostLayers(stores,deliveries,asOf=businessDate()) {
  return readCostLayers(stores,deliveries,asOf,null);
}
async function readCostLayers(stores,deliveries,asOf,originals) {
  const result=new Map();
  if(!deliveries.length)return result;
  const orderIds=deliveries.filter(r=>r.document_type==='SalesOrder').map(r=>r.document_id);
  const fieldIds=deliveries.filter(r=>r.document_type==='FieldSale').map(r=>r.document_id);
  const [orders,sales,invoices,fieldLines,movements,accountRows,rounding]=await Promise.all([
    rowsByIds(stores.SalesOrder,'id',orderIds),rowsByIds(stores.FieldSale,'id',fieldIds),
    rowsByIds(stores.Invoice,'sales_order_id',orderIds),rowsByIds(stores.FieldSaleLine,'field_sale_id',fieldIds),
    rowsByIds(stores.StockMovement,'document_id',[...orderIds,...fieldIds]),readRecords(stores.Account),
    originals?[]:rowsByIds(stores.StockMovement,'product_id',deliveries.flatMap(d=>d.lines.map(r=>r.product_id)),{document_type:'DegustationRoundingCorrection'}),
  ]);
  const accounts=resolveAccountConsolidations(accountRows), srcIds=[...invoices.map(r=>r.id),...fieldIds];
  const scopedIssues=new Set(movements.map(m=>m.id));
  const [journalRows,invoiceRows,corrections,replacements]=await Promise.all([rowsByIds(stores.JournalEntry,'source_document_id',srcIds),rowsByIds(stores.InvoiceLine,'invoice_id',invoices.map(r=>r.id)),
    originals?new Map():roundingEvidence(stores,rounding,scopedIssues,accounts,asOf),
    loadReplacementLayers(stores,deliveries.filter(row=>row.replacement && row.date<=asOf),accounts)]);
  const retired=journalRows.filter(j=>j.status==='reversed' && j.source_module==='sales' && j.source_document_type==='Invoice');
  const [offsets,audits]=await Promise.all([
    rowsByIds(stores.JournalEntry,'reversal_of',retired.map(j=>j.id),{status:{$in:['posted','reversed']}}),
    rowsByIds(stores.AuditLog,'entity_id',invoices.filter(i=>i.posted_sale_edit).map(i=>i.id),{action:'edit_posted_sale',module:'sales',entity_type:'Invoice'}),
  ]);
  const journalLines=index(await rowsByIds(stores.JournalLine,'journal_id',[...journalRows,...offsets].filter(r=>['sales','field_sales'].includes(r.source_module)).map(r=>r.id)),'journal_id');
  const reversals=index(offsets,'reversal_of'),edits=index(audits,'entity_id');
  const byJournalSource=index(journalRows,'source_document_id'),byOrder=index(orders,'id'),bySale=index(sales,'id'),byInvoice=index(invoices,'sales_order_id');
  const byMove=index(movements,'document_id'),byInvoiceLine=index(invoiceRows,'invoice_id'),byFieldLine=index(fieldLines,'field_sale_id');
  for(const delivery of deliveries) {
    let verified=[],reviewJournalId='';
    if(delivery.document_type==='SpoilageRecord'){
      verified=replacements.get(delivery.document_id)||[];
    }else try{
      const order=delivery.document_type==='SalesOrder',id=delivery.document_id;
      check(order||delivery.document_type==='FieldSale');
      const sale=(order?byOrder:bySale).get(id)?.[0], invoice=order&&byInvoice.get(id)?.find(i=>i.id===sale?.invoice_id);
      check(sale && !sale.sale_reversal && !delivery.replacement);
      if(order)check(invoice && invoice.sales_order_id===id && !invoice.sale_reversal && ['posted','partially_paid','paid','overdue'].includes(invoice.status));
      else check(sale.status==='approved_posted' && sale.stock_moved_at);
      const source=order?invoice:sale, date=order?invoice.invoice_date:sale.transaction_date;
      const journals=(byJournalSource.get(source.id)||[]).filter(j=>j.source_module===(order?'sales':'field_sales') && j.source_document_type===(order?'Invoice':'FieldSale') && ['posted','reversed'].includes(j.status));
      let issues=(byMove.get(id)||[]).filter(m=>m.document_type===delivery.document_type && m.movement_type===(order?'customer_delivery':'field_delivery'));
      check(date===delivery.date && date<=asOf);
      const journal=order ? effectiveSaleJournal({invoice,order:sale,headers:journals,reversals,byJournal:journalLines,edits,issues,asOf}) : journals[0];
      check((order || journals.length===1) && journal?.id===source.journal_id && journal.entry_date===date);
      const lines=journalLines.get(journal.id)||[];
      reviewJournalId=journal.id;
      posted(journal,lines);
      const sold=(order?byInvoiceLine:byFieldLine).get(source.id)||[];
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
        check(basis && basis.proof.correctionJournal.entry_date<=asOf);
        issues=basis.issues;mapped=costAccounts(accounts,[...basis.effectiveCogsLines,...basis.effectiveInventoryLines],issues);basisJournal=basis.proof.correctionJournal.id;
      }
      verified=issues.map(m=>{
        const cogs=mapped.get(m.product_id)||'';
        if(originals && !basisJournal && cogs)originals.set(m.id,{issue:m,journal,cogs});
        const value={total_value:Number(m.total_value),cogs_account_id:cogs,basis_journal_id:basisJournal};
        if(corrections.has(m.id)){
          const proof=corrections.get(m.id);
          if(!basisJournal && proof && proof.matches(m,journal,cogs)) {
            value.total_value=proof.total_value;value.basis_journal_id=proof.journal_id;
          }else value.cogs_account_id='';
        }
        return {movement_id:m.id,source_type:delivery.document_type,source_id:id,journal_id:journal.id,...value,
          product_id:m.product_id,lot_number:m.lot_number||'',expiry_date:m.expiry_date||'',date,quantity:Number(m.quantity)};
      });
    }catch(e){if(!(e instanceof Unproved))throw e;}
    for(const line of delivery.lines){
      const layers=verified.filter(r=>r.product_id===line.product_id && r.lot_number===(line.lot_number||'') && r.expiry_date===(line.expiry_date||''));
      const exact=layers.length && layers.reduce((n,r)=>n+milli(r.quantity),0)===milli(line.quantity);
      const rows=exact?layers:[{product_id:line.product_id,source_type:delivery.document_type,source_id:delivery.document_id,movement_id:'',journal_id:'',cogs_account_id:'',
        ...(reviewJournalId?{review_journal_id:reviewJournalId}:{}),
        lot_number:line.lot_number||'',expiry_date:line.expiry_date||'',date:delivery.date,quantity:line.quantity,total_value:null}];
      if(!result.has(line.product_id))result.set(line.product_id,[]);result.get(line.product_id).push(...rows);
    }
  }
  return result;
}
