import {createHash} from 'node:crypto';
import {checkedJournalLines,journalCents,journalPayload} from './journal-validation.js';
const recordType='outlet_replacement_delivery', action='record_outlet_replacement_delivery', sourceModule='field_returns';
const invalid=()=>Object.assign(Error('Reconcile the replacement delivery, its stock issues and its journal before continuing.'),{status:409});
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
export const replacementDigest=value=>createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const recordFields='id record_type status point_key customer_id location_id product_id quantity unit outlet_replacement_batch_id outlet_replacement_receipt_id outlet_replacement_receipt_line_id record_number reported_date replacement_date replacement_receipt_reference replacement_warehouse_id replacement_cost total_value exchange_packaging_replacement_product_id exchange_packaging_replacement_quantity exchange_packaging_replacement_expense_account_id replacement_inventory_account_id journal_id journal_number recorded_by';
const movementFields='id document_type document_id movement_type movement_date source_warehouse_id destination_warehouse_id product_id quantity unit_cost total_value lot_number expiry_date production_order_id batch_number status customer_id location_id journal_id inventory_account_id recorded_by outlet_replacement_batch_id outlet_replacement_receipt_line_id';
const pick=(row,keys)=>Object.fromEntries(keys.split(' ').filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]));
export const replacementEvidenceHash=(record,movements,journal)=>replacementDigest({record:pick(record,recordFields),
  movements:movements.map(move=>pick(move,movementFields)).sort((a,b)=>a.id.localeCompare(b.id)),journal_payload:journal.posting_payload});

export function checkedReplacementBatch(event) {
  const batch=event?.outlet_replacement_record;
  if(!batch||event.id!==batch.id||event.action!==action||event.entity_type!=='OutletReplacementDelivery'||event.entity_id!==batch.id||
    event.module!=='outlet_replacements'||event.audit_source!=='server_verified'||event.user_id!==batch.recorded_by||
    event.outlet_replacement_point_key!==batch.point_key||event.outlet_replacement_date!==batch.date||typeof batch.reference!=='string'||
    event.outlet_replacement_reference_key!==batch.reference.trim().normalize('NFKC').replace(/\s+/gu,' ').toLowerCase()||
    event.outlet_replacement_checksum!==replacementDigest(batch)||
    !Array.isArray(batch.lines)||!batch.lines.length||new Set(batch.lines.map(line=>line.id)).size!==batch.lines.length||
    new Set(batch.lines.map(line=>line.receipt_line_id)).size!==batch.lines.length)throw invalid();
  return batch;
}

export function verifyOutletReplacementEvidence(record,event,moves,headers,journalLines) {
  if(record?.record_type!==recordType||record.status!=='replaced'||record.sale_reversal||!record.outlet_replacement_receipt_line_id)throw invalid();
  const batch=checkedReplacementBatch(event),line=batch.lines.find(row=>row.id===record.id),journal=headers[0];
  if(!line||line.receipt_line_id!==record.outlet_replacement_receipt_line_id||line.product_id!==record.product_id||line.quantity!==record.quantity||
    batch.id!==record.outlet_replacement_batch_id||batch.point_key!==record.point_key||batch.date!==record.replacement_date||
    batch.reference!==record.replacement_receipt_reference||batch.recorded_by!==record.recorded_by||
    headers.length!==1||journal.id!==record.journal_id||journal.status!=='posted'||journal.reversal_of||journal.reversed_by_journal||
    journal.source_module!==sourceModule||journal.posted_by!==batch.recorded_by||journal.entry_date!==batch.date||!journal.posting_payload||
    !moves.length||replacementEvidenceHash(record,moves,journal)!==line.evidence_hash||journalLines.some(l=>l.status!=='posted'))throw invalid();
  try {
    const expectedPayload=journalPayload({entryDate:batch.date,description:journal.description,sourceModule,sourceDocumentType:'SpoilageRecord',
      lines:checkedJournalLines(journalLines).lines});
    if(expectedPayload!==journal.posting_payload||journalCents(record.replacement_cost)!==journalCents(journal.total_debit)||
      journalCents(journal.total_credit)!==journalCents(journal.total_debit))throw invalid();
  }catch{throw invalid();}
  return record;
}
