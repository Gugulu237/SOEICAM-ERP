import {createHash} from 'node:crypto';
import {businessDate} from '../../lib/business-date.js';
import {requireAccountantStock} from './accountant-stock-access.js';
import {readRecords, rowsByIds} from './commercial-workspace.js';
import {verifyOutletExpiryEvent} from './outlet-expiry-receipts.js';
import {outletExpiryPoint} from './outlet-expiry-points.js';
import {verifyOutletReplacementEvidence} from './outlet-replacement-evidence.js';

const receiptType = 'outlet_expiry_receipt';
const reviewAction = 'review_outlet_replacement';
const conflict = () => Object.assign(Error('Review the original return receipt and its replacement deliveries.'), {status:409});
const invalid = message => Object.assign(Error(message), {status:400});
const count = value => Number.isSafeInteger(value) && value >= 0;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reviewId = lineId => 'OER-RV-' + digest(lineId);

function grouped(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row[key])) groups.set(row[key], []);
    groups.get(row[key]).push(row);
  }
  return groups;
}

// Use the same receipt evidence as the accounting register, including sibling
// products on multi-item receipts. Checking just the displayed line could hide
// a reversal or mismatch elsewhere on the same journal.
async function verifiedReceipts(stores, ids) {
  const [events, journals, movements, spoilage] = await Promise.all([
    rowsByIds(stores.AuditLog, 'id', ids),
    rowsByIds(stores.JournalEntry, 'source_document_id', ids, {source_document_type:'OutletExpiryReceipt'}),
    rowsByIds(stores.StockMovement, 'document_id', ids, {document_type:'OutletExpiryReceipt'}),
    rowsByIds(stores.SpoilageRecord, 'outlet_expiry_receipt_id', ids),
  ]);
  const ledger = grouped(await rowsByIds(stores.JournalLine, 'journal_id', journals.map(row => row.id)), 'journal_id');
  const byJournal = grouped(journals, 'source_document_id'), byMove = grouped(movements, 'document_id');
  // Delivery records link to outlet_replacement_receipt_id. Only original
  // collection rows participate in the receipt's immutable posting proof.
  const byReceipt = grouped(spoilage, 'outlet_expiry_receipt_id');
  const verified = new Map();
  for (const event of events) {
    try {
      const record = await verifyOutletExpiryEvent(stores, event, [
        byJournal.get(event.id) || [], byMove.get(event.id) || [], byReceipt.get(event.id) || [],
        ledger.get(event.outlet_expiry_proof?.record?.journal_id) || [],
      ]);
      verified.set(event.id, {record, checksum:event.outlet_expiry_checksum});
    } catch (error) {
      if (error.status !== 409) throw error;
    }
  }
  return verified;
}

function receiptRow(source) {
  return {
    id:source.id, receipt_id:source.outlet_expiry_receipt_id, reference:source.record_number,
    date:source.reported_date, point_key:source.point_key, customer_id:source.customer_id, customer_name:source.customer_name,
    location_id:source.location_id || '', location_name:source.location_name, product_id:source.product_id,
    product_name:source.product_name, unit:source.unit, collected_quantity:source.quantity,
    eligible_from:null, owed_quantity:null, issued_quantity:null, remaining_quantity:null, status:'blocked', deliveries:[],
  };
}

function reviewedBalance(events, line, checksum) {
  if (!events.length) return null;
  const event = events[0], proof = event.outlet_expiry_replacement_review;
  if (events.length !== 1 || event.id !== reviewId(line.id) || event.action !== reviewAction || event.module !== 'outlet_expiry' ||
      event.entity_type !== 'SpoilageRecord' || event.entity_id !== line.id || event.audit_source !== 'server_verified' ||
      !proof || !event.user_id || event.user_id !== proof.recorded_by || proof.version !== 1 ||
      proof.line_id !== line.id || proof.receipt_id !== line.receipt_id || proof.point_key !== line.point_key ||
      proof.product_id !== line.product_id || proof.collected_quantity !== line.collected_quantity || proof.source_checksum !== checksum ||
      !count(proof.owed_quantity) || proof.owed_quantity > line.collected_quantity || typeof proof.note !== 'string' || !proof.note.trim() || !proof.request_key ||
      event.outlet_expiry_replacement_request !== digest([proof.recorded_by, proof.request_key]) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(proof.date) || proof.date < line.date ||
      event.outlet_expiry_replacement_review_checksum !== reviewDigest(proof)) throw conflict();
  return {quantity:proof.owed_quantity,date:proof.date};
}

// Explicit keys give the same checksum after PostgreSQL reorders JSON object keys.
function reviewDigest(p) {
  return digest([p.version, p.line_id, p.receipt_id, p.point_key, p.source_checksum, p.collected_quantity, p.product_id,
    p.owed_quantity, p.note, p.date, p.recorded_by, p.request_key]);
}

function tally(row, issued, owed) {
  if (!count(issued) || issued > (owed ?? 0)) throw conflict();
  row.owed_quantity = owed;
  row.issued_quantity = issued;
  row.remaining_quantity = owed == null ? null : owed - issued;
  if (owed == null) row.status = 'review';
  else if (!owed) row.status = 'not_required';
  else if (issued === owed) row.status = 'fulfilled';
  else row.status = issued ? 'partial' : 'pending';
}

function deliveryClaims(batches) {
  const claims = new Map(), uncertainPoints = new Set();
  for (const batch of batches) {
    const lines = batch.outlet_replacement_record?.lines;
    // An unidentifiable delivery could belong to any return at this point.
    // Keep the other branches available to the supply team.
    if (!Array.isArray(lines) || !lines.length || lines.some(line => !line?.id || !line.receipt_line_id)) {
      uncertainPoints.add(batch.outlet_replacement_point_key);
      continue;
    }
    for (const line of lines) {
      if (!claims.has(line.receipt_line_id)) claims.set(line.receipt_line_id, []);
      claims.get(line.receipt_line_id).push({batch, line});
    }
  }
  return {claims, uncertainPoints};
}

async function readObligations(stores, {pointKey, pointKeys, receiptLineIds} = {}) {
  const filters = {record_type:receiptType};
  if (pointKeys) filters.point_key = {$in:pointKeys};
  if (pointKey) {
    if (pointKeys && !pointKeys.includes(pointKey)) return [];
    filters.point_key = pointKey;
  }
  if (pointKeys?.length === 0 || receiptLineIds?.length === 0) return [];
  let sources;
  if (receiptLineIds) {
    // Query the unique line IDs, then enforce the permitted point(s) before
    // loading their accounting evidence. This also bounds long point filters.
    const scoped = pointKeys && new Set(pointKeys);
    sources = (await rowsByIds(stores.SpoilageRecord, 'id', receiptLineIds, {record_type:receiptType}))
      .filter(row => (!pointKey || row.point_key === pointKey) && (!scoped || scoped.has(row.point_key)));
  } else if (!pointKey && pointKeys) sources = await rowsByIds(stores.SpoilageRecord, 'point_key', pointKeys, {record_type:receiptType});
  else sources = await readRecords(stores.SpoilageRecord, filters);
  if (!sources.length) return [];
  const ids = sources.map(row => row.id);
  const [receipts, reviews, deliveries, batches] = await Promise.all([
    verifiedReceipts(stores, sources.map(row => row.outlet_expiry_receipt_id)),
    rowsByIds(stores.AuditLog, 'id', ids.map(reviewId)),
    rowsByIds(stores.SpoilageRecord, 'outlet_replacement_receipt_line_id', ids),
    rowsByIds(stores.AuditLog, 'outlet_replacement_point_key', sources.map(row => row.point_key), {action:'record_outlet_replacement_delivery'}),
  ]);
  const byReview = grouped(reviews, 'id'), bySource = grouped(deliveries, 'outlet_replacement_receipt_line_id');
  const {claims, uncertainPoints} = deliveryClaims(batches), result = [];
  const deliveryIds = deliveries.map(row => row.id);
  const [moves, journals, lines] = await Promise.all([
    rowsByIds(stores.StockMovement, 'document_id', deliveryIds, {document_type:'SpoilageRecord'}),
    rowsByIds(stores.JournalEntry, 'source_document_id', deliveryIds, {source_document_type:'SpoilageRecord'}),
    rowsByIds(stores.JournalLine, 'journal_id', deliveries.map(row => row.journal_id)),
  ]);
  const movementByDelivery = grouped(moves, 'document_id'), journalByDelivery = grouped(journals, 'source_document_id');
  const linesByJournal = grouped(lines, 'journal_id'), today = businessDate();
  for (const source of sources) {
    const row = receiptRow(source), receipt = receipts.get(row.receipt_id);
    try {
      const record = receipt?.record, line = record?.lines?.find(item => item.spoilage_id === source.id);
      if (uncertainPoints.has(row.point_key) || !line || source.status !== 'written_off' || record.point_key !== row.point_key || record.customer_id !== row.customer_id ||
          (record.location_id || '') !== row.location_id || record.date !== row.date || line.product_id !== row.product_id ||
          line.quantity !== row.collected_quantity || !count(line.quantity) || !line.quantity) throw conflict();
      const review = byReview.get(reviewId(row.id)) || [];
      let owed = line.replacement_due_quantity, eligibleFrom = row.date;
      if (record.policy === 'outlet-expiry-receipt-v1' && owed === undefined && source.replacement_due_quantity === undefined) {
        const confirmation = reviewedBalance(review, row, receipt.checksum);
        owed = confirmation?.quantity ?? null;
        eligibleFrom = confirmation?.date ?? null;
      } else if (record.policy !== 'outlet-expiry-receipt-v2' || review.length || !count(owed) ||
          owed > line.quantity || owed !== source.replacement_due_quantity) throw conflict();
      const issued = bySource.get(row.id) || [], expected = claims.get(row.id) || [];
      if (issued.length !== expected.length) throw conflict();
      const byId = new Map(expected.map(claim => [claim.line.id, claim]));
      if (byId.size !== expected.length) throw conflict();
      const history = [];
      for (const delivery of issued) {
        const claim = byId.get(delivery.id);
        if (!claim || delivery.record_type !== 'outlet_replacement_delivery' || delivery.status !== 'replaced' ||
            delivery.outlet_replacement_batch_id !== claim.batch.id || delivery.outlet_replacement_receipt_id !== row.receipt_id ||
            delivery.customer_id !== row.customer_id || (delivery.location_id || '') !== row.location_id || delivery.point_key !== row.point_key ||
            delivery.product_id !== row.product_id || !count(delivery.quantity) || !delivery.quantity || !eligibleFrom ||
            delivery.replacement_date < eligibleFrom || delivery.replacement_date > today) throw conflict();
        try {
          verifyOutletReplacementEvidence(delivery, claim.batch, movementByDelivery.get(delivery.id) || [],
            journalByDelivery.get(delivery.id) || [], linesByJournal.get(delivery.journal_id) || []);
        } catch { throw conflict(); }
        history.push({id:delivery.id,date:delivery.replacement_date,reference:delivery.replacement_receipt_reference,
          quantity:delivery.quantity,journal_id:delivery.journal_id});
      }
      tally(row, history.reduce((sum, item) => sum + item.quantity, 0), owed);
      row.eligible_from = eligibleFrom;
      row.deliveries = history.sort((a,b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    } catch (error) {
      if (error.status !== 409) throw error;
    }
    result.push({row, receipt});
  }
  return result;
}

export async function loadOutletReplacementRows(stores, options) {
  const records = await readObligations(stores, options);
  return records.map(entry => entry.row).sort((a,b) => String(a.date || '').localeCompare(String(b.date || '')) || a.id.localeCompare(b.id));
}

export async function reviewOutletReplacement(client, user, body) {
  await requireAccountantStock(client, user);
  const stores = client.asServiceRole.entities;
  const {receiptLineId, pointKey, owedQuantity, requestKey} = body;
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (!count(owedQuantity) || !note || note.length > 500 || typeof receiptLineId !== 'string' || !receiptLineId || receiptLineId.length > 200 ||
      typeof requestKey !== 'string' || !requestKey.trim() || requestKey.length > 160) throw invalid('Enter the confirmed quantity still owed and a review note.');
  await outletExpiryPoint(stores, pointKey);
  const [entry] = await readObligations(stores, {receiptLineIds:[receiptLineId], pointKey});
  if (!entry || entry.row.status === 'blocked') throw conflict();
  const {row, receipt} = entry;
  const requestId = digest([user.id,requestKey]);
  const [previous, requests] = await Promise.all([
    stores.AuditLog.get(reviewId(receiptLineId)),
    readRecords(stores.AuditLog, {outlet_expiry_replacement_request:requestId}),
  ]);
  if (requests.some(event => event.id !== reviewId(receiptLineId))) throw conflict();
  if (previous) {
    const proof = previous.outlet_expiry_replacement_review;
    if (proof?.recorded_by !== user.id || proof.request_key !== requestKey || proof.note !== note || proof.owed_quantity !== owedQuantity)
      throw Object.assign(Error('This return line already has a recorded replacement review.'), {status:409});
    return {row,reused:true};
  }
  if (row.status !== 'review' || owedQuantity > row.collected_quantity) throw invalid('Review an unconfirmed collection and enter a quantity within its returned units.');
  const proof = {version:1,line_id:row.id,receipt_id:row.receipt_id,point_key:row.point_key,source_checksum:receipt.checksum,
    product_id:row.product_id,collected_quantity:row.collected_quantity,owed_quantity:owedQuantity,note,date:businessDate(),recorded_by:user.id,request_key:requestKey};
  await stores.AuditLog.create({id:reviewId(row.id),action:reviewAction,module:'outlet_expiry',entity_type:'SpoilageRecord',entity_id:row.id,
    user_id:user.id,audit_source:'server_verified',description:'Confirmed outstanding replacements for '+row.reference,
    outlet_expiry_replacement_request:requestId,outlet_expiry_replacement_review:proof,outlet_expiry_replacement_review_checksum:reviewDigest(proof)});
  tally(row, 0, owedQuantity);
  row.eligible_from = proof.date;
  return {row,reused:false};
}
