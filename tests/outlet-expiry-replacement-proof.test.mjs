import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, date } from './helpers/cashier.mjs';
import { resolveAccountConsolidations } from '../src/lib/account-consolidation.js';
import { journalPayload } from '../src/server/domain/journal-validation.js';
import { loadReplacementLayers } from '../src/server/domain/outlet-expiry-replacement-proof.js';

async function replacement({ recovered = true, legacy = false } = {}) {
  const { entities: s } = await fixture();
  const account = legacy ? 'cogs' : 'expense';
  const packaging = await s.Account.create({ account_type: 'asset', normal_balance: 'debit' });
  const source = await s.SpoilageRecord.create({ record_type: 'field_expired_return', status: 'replaced',
    product_id: legacy ? 'fresh' : 'old', quantity: legacy ? 3 : 6, replacement_warehouse_id: 'factory',
    collection_warehouse_id: 'quarantine', replacement_date: date, replacement_cost: 99.89, total_value: 99.89,
    ...!legacy && { exchange_packaging_replacement_product_id: 'fresh', exchange_packaging_replacement_quantity: 3,
      exchange_packaging_replacement_expense_account_id: account } });
  const header = await s.JournalEntry.create({ status: 'posted', entry_date: date, source_module: 'field_returns',
    source_document_type: 'SpoilageRecord', source_document_id: source.id, description: 'Replacement test', total_debit: 99.89, total_credit: 99.89 });
  await s.SpoilageRecord.update(source.id, { journal_id: header.id });
  const actions = [{ account_id: account, debit: recovered ? 89.79 : 99.89, credit: 0,
    description: recovered ? 'Net cost of no-charge replacement' : 'Cost of no-charge replacement' }];
  if (recovered) actions.push({ account_id: packaging.id, debit: 10.10, credit: 0, description: 'Recover Cup from expired products' });
  actions.push({ account_id: 'inventory', debit: 0, credit: 99.89, description: 'Fresh inventory issued for replacement' });
  const lines = await s.JournalLine.bulkCreate(actions.map(line => ({ ...line, journal_id: header.id, status: 'posted' })));
  if (!legacy) await s.JournalEntry.update(header.id, { posting_payload: journalPayload({
    entryDate: date, description: header.description, sourceModule: header.source_module, sourceDocumentType: 'SpoilageRecord', lines }) });
  const moves = [];
  for (let i = 0; i < 2; i++) moves.push(await s.StockMovement.create({ product_id: 'fresh', movement_type: 'promotional_issue',
    product_name: 'Yogurt', document_type: 'SpoilageRecord', document_id: source.id, source_warehouse_id: 'factory',
    total_value: i ? 69.88 : 30.01, quantity: i + 1, lot_number: 'LOT-' + i, expiry_date: '2027-02-01',
    movement_date: date, status: 'approved', ...!legacy && { journal_id: header.id, inventory_account_id: 'inventory' } }));
  let recoveryMove, recoveryResult;
  if (recovered) {
    const row = { product_id: 'cup', product_name: 'Cup', lot_number: 'REC-CUP', account_id: packaging.id,
      value: 10.10, quantity: 5, journal_id: header.id };
    recoveryMove = await s.StockMovement.create({ product_id: 'cup', lot_number: row.lot_number,
      document_type: 'ExpiryRecovery', document_id: 'recovery', exchange_return_record_id: source.id,
      movement_type: 'packaging_recovery', destination_warehouse_id: 'quarantine', movement_date: date,
      status: 'approved', journal_id: header.id, inventory_account_id: packaging.id, quantity: 5, total_value: 10.10 });
    recoveryResult = { source_record_id: source.id, recovery_id: 'recovery', recovered: [row], recovered_value: 10.10, journal_id: header.id };
    await s.SpoilageRecord.update(source.id, { exchange_packaging_recovery_id: 'recovery', exchange_packaging_result: recoveryResult });
  }
  const delivery = { document_id: source.id, document_type: 'SpoilageRecord', replacement: true, date,
    lines: moves.map(({ product_id, quantity, lot_number, expiry_date }) => ({ product_id, quantity, lot_number, expiry_date })) };
  const load = async () => (await loadReplacementLayers(s, [delivery], resolveAccountConsolidations(await s.Account.list()))).get(source.id);
  return { s, source, header, lines, moves, delivery, load, recoveryMove, recoveryResult };
}

test('replacement lots keep their gross issued cost and original expense journal when that journal also valued earlier containers', async () => {
  const f = await replacement();
  const layers = await f.load();
  assert.deepEqual(layers, f.moves.map(move => ({ product_id: 'fresh', date, lot_number: move.lot_number, expiry_date: move.expiry_date,
    quantity: move.quantity, total_value: move.total_value, movement_id: move.id, source_type: 'SpoilageRecord', source_id: f.source.id,
    journal_id: f.header.id, basis_account_id: 'expense', basis_kind: 'replacement' })));
  assert.equal((await f.s.StockMovement.list()).filter(row => row.movement_type === 'packaging_recovery').length, 1);
});

test('legacy expense basis can be proved by the posted replacement journal and the stock issues', async () => {
  const f = await replacement({ recovered: false, legacy: true });
  assert.deepEqual((await f.load()).map(layer => layer.basis_account_id), ['cogs', 'cogs']);
  await f.s.JournalLine.update(f.lines[0].id, { description: 'Cost of goods sold' });
  assert.equal(await f.load(), undefined);
});

test('a later, separately journaled valuation of containers does not alter the cost of the replacement', async () => {
  const f = await replacement({ recovered: false });
  await f.s.SpoilageRecord.update(f.source.id, { exchange_packaging_result: { source_record_id: f.source.id,
    recovered: [{ value: 8, journal_id: 'later-valuation' }], recovered_value: 8, journal_id: '' } });
  assert.deepEqual((await f.load()).map(layer => layer.total_value), [30.01, 69.88]);
});

test('modern expense postings cannot lose the original posting payload even when there was no packaging', async () => {
  const f = await replacement({ recovered: false });
  await f.s.JournalEntry.update(f.header.id, { posting_payload: '' });
  assert.equal(await f.load(), undefined);
});

test('a deferred delivery requires its completed batch even when its receipt, issues and journal agree', async () => {
  const f = await replacement({ recovered: false });
  const point = { customer_id: 'customer-a', location_id: 'branch-a', point_key: 'location:branch-a' };
  const original = await f.s.SpoilageRecord.create({ ...point, record_type: 'outlet_expiry_receipt', status: 'written_off',
    product_id: 'fresh', quantity: 5, journal_id: 'prior-loss-journal', outlet_expiry_receipt_id: 'prior-receipt', reported_date: date });
  const deferred = { ...point, record_type: 'outlet_replacement_delivery', reported_date: date, product_id: 'fresh',
    quantity: 3, outlet_replacement_receipt_id: original.outlet_expiry_receipt_id, outlet_replacement_receipt_line_id: original.id,
    outlet_replacement_batch_id: 'delivery-batch' };
  await f.s.SpoilageRecord.update(f.source.id, deferred);
  assert.equal(await f.load(), undefined);
});

const conflictingEvidence = {
  'changed posting payload': f => f.s.JournalEntry.update(f.header.id, { posting_payload: 'stale' }),
  'reversed original': f => f.s.JournalEntry.update(f.header.id, { reversed_by_journal: 'reversal' }),
  'duplicate posted original': f => f.s.JournalEntry.create({ ...f.header, id: undefined }),
  'journal for another day': f => f.s.JournalEntry.update(f.header.id, { entry_date: '2026-01-01' }),
  'changed source quantity': f => f.s.SpoilageRecord.update(f.source.id, { exchange_packaging_replacement_quantity: 2 }),
  'changed source amount': f => f.s.SpoilageRecord.update(f.source.id, { replacement_cost: 99.87 }),
  'explicit account disagrees': f => f.s.SpoilageRecord.update(f.source.id, { exchange_packaging_replacement_expense_account_id: 'cogs' }),
  'different lot issue': f => f.s.StockMovement.update(f.moves[0].id, { lot_number: 'other' }),
  'wrong issue direction': f => f.s.StockMovement.update(f.moves[0].id, { destination_warehouse_id: 'other' }),
  'wrong issue journal': f => f.s.StockMovement.update(f.moves[0].id, { journal_id: 'other' }),
  'wrong inventory account': f => f.s.StockMovement.update(f.moves[0].id, { inventory_account_id: 'other' }),
  'unknown gross issue value': f => f.s.StockMovement.update(f.moves[0].id, { total_value: null }),
  'unaccounted recovery movement': f => f.s.StockMovement.update(f.recoveryMove.id, { journal_id: 'other' }),
  'different recovered item': f => f.s.StockMovement.update(f.recoveryMove.id, { product_id: 'other' }),
  'changed recovered carrying value': f => f.s.StockMovement.update(f.recoveryMove.id, { total_value: 12 }),
  'different recovered quantity': f => f.s.StockMovement.update(f.recoveryMove.id, { quantity: 3 }),
  'incorrect recovery summary': f => f.s.SpoilageRecord.update(f.source.id, {
    exchange_packaging_result: { ...f.recoveryResult, recovered_value: 10.11 } }),
  'unsafe treasury account': f => f.s.TreasuryAccount.create({ gl_account_id: 'inventory' }),
};
for (const [description, change] of Object.entries(conflictingEvidence)) {
  test('replacement cost proof rejects ' + description, async () => {
    const f = await replacement(); await change(f); assert.equal(await f.load(), undefined);
  });
}
