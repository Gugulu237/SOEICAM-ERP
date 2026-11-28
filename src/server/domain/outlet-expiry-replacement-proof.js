import { rowsByIds } from './commercial-workspace.js';
import { checkedJournalLines, journalCents, journalDate, journalPayload } from './journal-validation.js';
import { verifyOutletReplacementEvidence } from './outlet-replacement-evidence.js';

const sourceType = 'SpoilageRecord';
const expenseDescriptions = ['Cost of no-charge replacement', 'Net cost of no-charge replacement'];
class Unproved extends Error {}
function requireEvidence(condition) { if (!condition) throw new Unproved(); }
function money(value) {
  requireEvidence(value != null);
  try { return journalCents(value); } catch { throw new Unproved(); }
}
function quantity(value) {
  const raw = Number(value) * 1000, rounded = Math.round(raw);
  requireEvidence(rounded > 0 && Number.isSafeInteger(rounded) && Math.abs(raw - rounded) < 0.00001);
  return rounded;
}
function group(rows, field) {
  const result = new Map();
  for (const row of rows) {
    if (!result.has(row[field])) result.set(row[field], []);
    result.get(row[field]).push(row);
  }
  return result;
}
function checkAccount(account, types, treasury) {
  requireEvidence(account && types.includes(account.account_type) && account.normal_balance === 'debit' &&
    !account.is_treasury && !account.is_control_account && !treasury.has(account.id) &&
    account.account_number !== '1050' && (account.currency || 'XAF') === 'XAF');
}
function verifyJournal(record, header, lines) {
  requireEvidence(header && header.id === record.journal_id && header.source_module === 'field_returns' &&
    header.source_document_type === sourceType && header.source_document_id === record.id &&
    header.status === 'posted' && !header.reversed_by_journal && !header.reversal_of &&
    header.entry_date === record.replacement_date &&
    lines.every(line => line.journal_id === header.id && (!line.status || line.status === 'posted')));
  let checked;
  try { journalDate(header.entry_date); checked = checkedJournalLines(lines); } catch { throw new Unproved(); }
  requireEvidence(checked.lines.length === lines.length && money(header.total_debit) === money(checked.debit) &&
    money(header.total_credit) === money(checked.credit));
  if (record.exchange_packaging_replacement_expense_account_id) requireEvidence(header.posting_payload);
  if (header.posting_payload) requireEvidence(header.posting_payload === journalPayload({
    entryDate: header.entry_date, description: header.description,
    sourceModule: header.source_module, sourceDocumentType: sourceType, lines: checked.lines,
  }));
}

// Only recovery valued inside the original replacement journal explains its
// split debit. Packaging valued later belongs to a separate journal. Neither
// the original containers nor their values become part of this new receipt.
function verifyOriginalRecovery(record, header, debits, movements, accounts, treasury) {
  const result = record.exchange_packaging_result;
  const originalMoves = movements.filter(move => money(move.total_value) > 0);
  const rows = result?.recovered || [];
  requireEvidence(Array.isArray(rows));
  const originalRows = rows.filter(row => row.journal_id === header.id);
  requireEvidence(originalRows.length === debits.length && originalMoves.length === debits.length);
  if (!debits.length) {
    requireEvidence(!result?.journal_id);
    return 0;
  }
  requireEvidence(header.posting_payload && result.source_record_id === record.id && result.journal_id === header.id &&
    result.recovery_id && result.recovery_id === record.exchange_packaging_recovery_id &&
    money(result.recovered_value) === rows.reduce((sum, row) => sum + money(row.value ?? 0), 0));

  const unmatched = new Set(originalMoves), unposted = new Set(debits);
  let recovered = 0;
  for (const row of originalRows) {
    const amount = money(row.value);
    requireEvidence(amount > 0 && row.lot_number && row.product_id && row.product_name && row.account_id);
    checkAccount(accounts.byId.get(row.account_id), ['asset'], treasury);
    const move = [...unmatched].find(m => m.product_id === row.product_id && m.lot_number === row.lot_number);
    requireEvidence(move && move.document_id === result.recovery_id && move.status === 'approved' && move.journal_id === header.id &&
      move.movement_date === header.entry_date && move.inventory_account_id === row.account_id &&
      move.destination_warehouse_id && move.destination_warehouse_id === record.collection_warehouse_id &&
      !move.source_warehouse_id && quantity(move.quantity) === quantity(row.quantity) && money(move.total_value) === amount);
    const debit = [...unposted].find(line => line.account_id === row.account_id && money(line.debit) === amount &&
      line.description === 'Recover ' + row.product_name + ' from expired products');
    requireEvidence(debit);
    unmatched.delete(move); unposted.delete(debit); recovered += amount;
  }
  return recovered;
}

function verifyCollectionLink(record, original) {
  requireEvidence(original && original.record_type === 'outlet_expiry_receipt' && original.status === 'written_off' &&
    original.journal_id && original.outlet_expiry_receipt_id === record.outlet_replacement_receipt_id &&
    record.outlet_replacement_receipt_id && record.outlet_replacement_batch_id && record.customer_id &&
    original.customer_id === record.customer_id && (original.location_id || '') === (record.location_id || '') &&
    original.point_key === record.point_key && record.point_key === (record.location_id ? 'location:' + record.location_id : 'customer:' + record.customer_id) &&
    original.product_id === record.product_id && quantity(record.quantity) <= quantity(original.quantity) &&
    original.reported_date <= record.replacement_date && record.reported_date === record.replacement_date);
}

function prove(record, delivery, sourceHeaders, lines, moves, recoveredMoves, accounts, treasury, original, batch) {
  const laterDelivery = record?.record_type === 'outlet_replacement_delivery';
  const headers = sourceHeaders.filter(j => j.source_module === 'field_returns' && ['posted','reversed'].includes(j.status));
  const issues = moves.filter(m => m.movement_type === 'promotional_issue');
  requireEvidence((laterDelivery || record?.record_type === 'field_expired_return') && record.status === 'replaced' &&
    !record.sale_reversal && record.replacement_date === delivery.date && headers.length === 1);
  const journal = headers[0];
  verifyJournal(record, journal, lines);
  if (laterDelivery) {
    verifyCollectionLink(record, original);
    try { verifyOutletReplacementEvidence(record, batch, moves, sourceHeaders, lines); }
    catch (error) { if (error.status === 409) throw new Unproved(); throw error; }
  }
  const credits = lines.filter(line => Number(line.credit) > 0);
  const expenses = lines.filter(line => expenseDescriptions.includes(line.description) && Number(line.debit) > 0);
  requireEvidence(credits.length === 1 && credits[0].description === 'Fresh inventory issued for replacement' && expenses.length === 1);
  const credit = credits[0], expense = expenses[0];
  checkAccount(accounts.byId.get(credit.account_id), ['asset'], treasury);
  const expenseTypes = ['expense', 'other_expense', 'cogs'];
  checkAccount(accounts.byId.get(expense.account_id), expenseTypes, treasury);
  const basisId = accounts.canonicalId(expense.account_id), basis = accounts.byId.get(basisId);
  checkAccount(basis, expenseTypes, treasury);
  requireEvidence(basis.is_active !== false && basis.is_posting !== false &&
    (!record.exchange_packaging_replacement_expense_account_id || record.exchange_packaging_replacement_expense_account_id === expense.account_id));
  const recovery = verifyOriginalRecovery(record, journal, lines.filter(line => line !== credit && line !== expense), recoveredMoves, accounts, treasury);
  if (laterDelivery) requireEvidence(journal.posting_payload && !recovery && !record.exchange_packaging_result &&
    (!record.exchange_packaging_replacement_product_id || record.exchange_packaging_replacement_product_id === record.product_id) &&
    quantity(record.exchange_packaging_replacement_quantity ?? record.quantity) === quantity(record.quantity));
  const gross = money(credit.credit);
  requireEvidence(gross === money(expense.debit) + recovery && gross === money(record.replacement_cost) &&
    (record.total_value == null || money(record.total_value) === gross) && expense.description === expenseDescriptions[recovery ? 1 : 0]);

  const product = record.exchange_packaging_replacement_product_id || record.product_id;
  requireEvidence(product);
  const expectedQuantity = quantity(record.exchange_packaging_replacement_quantity ?? record.quantity);
  const lotKey = row => JSON.stringify([row.product_id, row.lot_number || '', row.expiry_date || '']);
  const lots = new Map();
  let issuedQuantity = 0, issuedValue = 0;
  const layers = issues.map(move => {
    requireEvidence(move.product_id === product && move.status === 'approved' && move.movement_date === delivery.date &&
      move.source_warehouse_id && (!record.replacement_warehouse_id || move.source_warehouse_id === record.replacement_warehouse_id) &&
      !move.destination_warehouse_id && (!move.qc_status || move.qc_status === 'approved') &&
      (!record.replacement_dispatch_id || move.dispatch_id === record.replacement_dispatch_id) &&
      (!move.journal_id || move.journal_id === journal.id) && (!move.inventory_account_id || move.inventory_account_id === credit.account_id));
    if (laterDelivery) requireEvidence(move.journal_id === journal.id && move.inventory_account_id === credit.account_id);
    const qty = quantity(move.quantity), value = money(move.total_value), key = lotKey(move);
    requireEvidence(move.id && value > 0);
    lots.set(key, (lots.get(key) || 0) + qty); issuedQuantity += qty; issuedValue += value;
    return { movement_id: move.id, source_type: sourceType, source_id: record.id, journal_id: journal.id,
      basis_kind: 'replacement', basis_account_id: basisId, product_id: product, lot_number: move.lot_number || '',
      expiry_date: move.expiry_date || '', date: delivery.date, quantity: qty / 1000, total_value: value / 100 };
  });
  requireEvidence(issuedQuantity === expectedQuantity && issuedValue === gross && delivery.lines.length === lots.size);
  for (const line of delivery.lines) {
    const key = lotKey(line);
    requireEvidence(lots.get(key) === quantity(line.quantity)); lots.delete(key);
  }
  return layers;
}

export async function loadReplacementLayers(stores, deliveries, accounts) {
  const candidates = group(deliveries.filter(d => d.document_type === sourceType), 'document_id');
  const ids = [...candidates.keys()], result = new Map();
  if (!ids.length) return result;
  const [records, journals, issueRows, recoveryRows] = await Promise.all([
    rowsByIds(stores.SpoilageRecord, 'id', ids),
    rowsByIds(stores.JournalEntry, 'source_document_id', ids, { source_document_type: sourceType }),
    rowsByIds(stores.StockMovement, 'document_id', ids, { document_type: sourceType }),
    rowsByIds(stores.StockMovement, 'exchange_return_record_id', ids, { document_type: 'ExpiryRecovery', movement_type: 'packaging_recovery' }),
  ]);
  const posted = journals.filter(j => j.source_module === 'field_returns' && ['posted', 'reversed'].includes(j.status));
  const deferred = records.filter(r => r.record_type === 'outlet_replacement_delivery');
  const [lineRows, originalReturns, events] = await Promise.all([
    rowsByIds(stores.JournalLine, 'journal_id', posted.map(j => j.id)),
    rowsByIds(stores.SpoilageRecord, 'id', deferred.map(r => r.outlet_replacement_receipt_line_id)),
    rowsByIds(stores.AuditLog, 'id', deferred.map(r => r.outlet_replacement_batch_id)),
  ]);
  const originals = new Map(originalReturns.map(row => [row.id, row]));
  const batches = new Map(events.map(row => [row.id, row]));
  const treasury = new Set((await rowsByIds(stores.TreasuryAccount, 'gl_account_id', lineRows.map(l => l.account_id))).map(t => t.gl_account_id));
  const headers = group(journals, 'source_document_id'), lines = group(lineRows, 'journal_id');
  const issues = group(issueRows, 'document_id'), recoveries = group(recoveryRows, 'exchange_return_record_id');
  for (const record of records) {
    const deliveriesForRecord = candidates.get(record.id);
    if (deliveriesForRecord?.length !== 1) continue;
    try {
      result.set(record.id, prove(record, deliveriesForRecord[0], headers.get(record.id) || [], lines.get(record.journal_id) || [],
        issues.get(record.id) || [], recoveries.get(record.id) || [], accounts, treasury, originals.get(record.outlet_replacement_receipt_line_id),
        batches.get(record.outlet_replacement_batch_id)));
    } catch (error) { if (!(error instanceof Unproved)) throw error; }
  }
  return result;
}
