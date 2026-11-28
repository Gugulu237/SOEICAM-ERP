import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, date } from './helpers/cashier.mjs';
import { salesOrderAction } from '../src/server/domain/sales-orders.js';
import { outletExpiryWorkspace } from '../src/server/domain/outlet-expiry-workspace.js';
import { recordOutletExpiryReceipt } from '../src/server/domain/outlet-expiry-receipts.js';
import { promotionExchangeReport } from '../src/server/domain/promotion-exchange-report.js';

const manager = { id: 'gm', role: 'admin', full_name: 'Test Manager' };
const productId = 'product-a';
const customerId = 'customer-a';
const saleUnitCost = 35.25;
const replacementUnitCost = 42.50;
const cupUnitCost = 6.25;

async function priorExchange({ priorRecovery, ordinaryUnits }) {
  const env = await fixture();
  const { client, entities: s } = env;
  client.auth.me = async () => manager;
  client.entities.Employee.filter = s.Employee.filter;
  // These two production writers use a deterministic ID for replay.
  for (const name of ['AuditLog', 'Warehouse']) {
    const create = s[name].create;
    s[name].create = async input => {
      if (!input.id) return create(input);
      assert.ok(!env.rows[name].some(row => row.id === input.id));
      env.rows[name].push(structuredClone(input));
      return structuredClone(input);
    };
  }
  await s.CompanySettings.update('settings', { company_name: 'Test Producer', next_invoice_number: 1 });
  await s.Employee.update('cashier', { role: 'employee' });
  await s.Warehouse.update('factory', { warehouse_type: priorRecovery ? 'cold_room' : 'finished_goods' });
  if (priorRecovery) {
    const central = await s.Warehouse.create({ name: 'Central', warehouse_type: 'general', central_inventory_pool: true, is_active: true });
    const config = { policy: 'central-company-stock-v1', enabled: true, effective_date: date,
      activation_id: 'CIA-' + 'a'.repeat(64), central_warehouse_id: central.id };
    await s.CompanySettings.update('settings', { centralized_inventory: config });
    await s.AuditLog.create({ id: config.activation_id, user_id: manager.id, module: 'inventory',
      action: 'activate_central_inventory', entity_type: 'CompanySettings', entity_id: 'settings',
      audit_source: 'server_verified', centralized_inventory_policy: config.policy, centralized_inventory_activation: config });
    await s.Warehouse.create({ name: 'Returns', warehouse_type: 'quarantine', customer_supply_return_bin: true,
      source_warehouse_id: 'factory', is_active: true });
  }
  const warehouse = await s.Warehouse.create({ name: 'Clean cups', warehouse_type: 'packaging', is_active: true });
  const packaging = await s.Account.create({ account_number: 'TEST-PACK', name: 'Test packaging', account_type: 'asset',
    is_posting: true, is_active: true, normal_balance: 'debit', balance: 0, currency: 'XAF' });
  await s.PostingRule.create({ rule_key: 'packaging_inventory', account_id: packaging.id, is_active: true });
  const cup = await s.Product.create({ name: 'Test cup 450g', inventory_type: 'packaging', material_group: 'Packaging',
    unit_of_measure: 'ea', storage_unit: 'ea', current_cost: cupUnitCost, inventory_account_id: packaging.id,
    is_active: true, configuration_status: 'ready' });
  const components = [{ component_type: 'product', product_id: cup.id, quantity: 1, unit: 'ea', recover_on_exchange: true }];
  await s.Product.update(productId, { name: 'Test packed product', unit_of_measure: 'ea', storage_unit: 'ea',
    cogs_account_id: 'cogs', inventory_account_id: 'inventory', current_cost: 91, selling_price: 500,
    components: priorRecovery ? components : [] });
  async function stock(quantity, unitCost, lot) {
    return s.StockBalance.create({ warehouse_id: 'factory', product_id: productId, quantity, unit_cost: unitCost,
      total_value: quantity * unitCost, lot_number: lot, qc_status: 'approved', expiry_date: '2099-01-01' });
  }
  const stockSource = priorRecovery ? { sourceType: 'company' } : { sourceType: 'warehouse', warehouseId: 'factory' };
  const order = body => salesOrderAction(client, manager, { action: 'recordSuppliedOrder', ...stockSource,
    sellerId: 'cashier', customerId, date, requestKey: crypto.randomUUID(),
    ...body });
  const sold = 2 + ordinaryUnits;
  await stock(sold, saleUnitCost, 'SALE-LOT');
  const sale = await order({ paymentType: 'credit', expectedTotal: sold * 500, receiptReference: 'TEST-SALE',
    lines: [{ product_id: productId, quantity: sold, unit_price: 500, discount_pct: 0 }], replacementsDeclared: false, stockReplacements: [] });
  await stock(2, replacementUnitCost, 'REPLACEMENT-LOT');
  await order({ paymentType: 'exchange', expectedTotal: 0, receiptReference: 'TEST-EXCHANGE', lines: [], replacementsDeclared: true,
    stockReplacements: [{ product_id: productId, quantity: 2, reason: 'expired', lot_number: 'SALE-LOT', expiry_date: '2020-01-01' }] });
  const [exchange] = await s.SpoilageRecord.filter({ record_type: 'field_expired_return' });
  const [issue] = await s.StockMovement.filter({ document_id: exchange.id, movement_type: 'promotional_issue' });
  const [expense] = await s.Account.filter({ account_number: 'CUSTOMER-REPLACEMENTS' });
  assert.equal(issue.total_value, 2 * replacementUnitCost);
  assert.equal(expense.balance, 2 * replacementUnitCost - (priorRecovery ? 2 * cupUnitCost : 0));
  // Neither later product/recipe costs nor the current posting rule may revalue the exchange.
  await s.Product.update(productId, { current_cost: 123, cost_price: 133, standard_cost: 177, components });
  const [replacementRule] = await s.PostingRule.filter({ rule_key: 'customer_replacement_expense' });
  await s.PostingRule.update(replacementRule.id, { account_id: 'expense' });
  return { ...env, s, warehouse, cup, packaging, sale, exchange, issue, expense };
}

for (const scenario of [
  { name: 'a replacement whose earlier exchange recovered two cups', priorRecovery: true, ordinaryUnits: 0, returnedCups: 1 },
  { name: 'a mixed receipt of paid and replacement units whose earlier exchange had no packaging', priorRecovery: false, ordinaryUnits: 1, returnedCups: 0 },
]) {
  test('collecting ' + scenario.name + ' uses the original expense once', async () => {
    const f = await priorExchange(scenario);
    const { s } = f;
    const before = structuredClone(f.rows);
    const priorCups = before.StockBalance.filter(row => row.product_id === f.cup.id);
    assert.equal(priorCups.reduce((q, row) => q + row.quantity, 0), scenario.priorRecovery ? 2 : 0);
    const units = 2 + scenario.ordinaryUnits;
    const paidCost = saleUnitCost * scenario.ordinaryUnits;
    const replacementCost = 2 * replacementUnitCost;
    const original = paidCost + replacementCost;
    const recovered = scenario.returnedCups * cupUnitCost;
    const point = () => outletExpiryWorkspace(f.client, manager, { pointKey: 'customer:' + customerId, date });
    const product = (await point()).products.find(row => row.id === productId);
    assert.equal(product?.available_quantity, units, product?.cost_issue);
    const body = { date, customerId, reference: 'TEST-RETURN', requestKey: crypto.randomUUID(),
      warehouseId: scenario.returnedCups ? f.warehouse.id : '', usableConfirmed: Boolean(scenario.returnedCups),
      lines: [{ product_id: productId, quantity: units, recovered: scenario.returnedCups ? [{ product_id: f.cup.id, quantity: scenario.returnedCups }] : [] }] };
    const post = input => recordOutletExpiryReceipt(f.client, manager, input);
    const { record } = await post(body);
    assert.deepEqual([record.original_cost, record.recovered_value, record.expired_loss], [original, recovered, original - recovered]);
    const allocations = record.lines[0].cost_allocations;
    const replacement = allocations.find(row => row.source_type === 'SpoilageRecord');
    assert.equal(replacement.basis_account_id, f.expense.id);
    assert.equal(replacement.basis_kind, 'replacement');
    assert.deepEqual([replacement.source_id, replacement.journal_id, replacement.movement_id, replacement.quantity, replacement.value],
      [f.exchange.id, f.exchange.journal_id, f.issue.id, 2, replacementCost]);
    assert.equal(allocations.length, scenario.ordinaryUnits ? 2 : 1);
    if (scenario.ordinaryUnits) {
      const paid = allocations.find(row => row.source_type === 'SalesOrder');
      assert.deepEqual([paid.source_id, paid.journal_id, paid.quantity, paid.value],
        [f.sale.order.id, (await s.Invoice.get(f.sale.invoiceId)).journal_id, scenario.ordinaryUnits, paidCost]);
    }
    const journal = await s.JournalLine.filter({ journal_id: record.journal_id });
    const expected = [[record.loss_account_id, original - recovered, 0], [f.expense.id, 0, replacementCost]];
    if (recovered) expected.push([f.packaging.id, recovered, 0]);
    if (paidCost) expected.push(['cogs', 0, paidCost]);
    assert.deepEqual(journal.map(row => [row.account_id, row.debit, row.credit]).sort(), expected.sort());
    assert.equal((await s.Account.get(f.expense.id)).balance, f.expense.balance - replacementCost);
    assert.equal((await s.Account.get('cogs')).balance, before.Account.find(row => row.id === 'cogs').balance - paidCost);
    assert.equal((await s.Account.get(f.packaging.id)).balance, (scenario.priorRecovery ? 2 * cupUnitCost : 0) + recovered);

    for (const name of ['SalesOrder','SalesOrderLine','Invoice','InvoiceLine','Customer','CashCollection','Payment','TreasuryAccount','TreasuryTransaction']) {
      assert.deepEqual(f.rows[name], before[name], name);
    }
    for (const name of ['StockBalance','StockMovement']) {
      const finished = row => row.product_id === productId;
      assert.deepEqual(f.rows[name].filter(finished), before[name].filter(finished), name);
    }
    assert.deepEqual(await s.SpoilageRecord.get(f.exchange.id), f.exchange);
    assert.deepEqual(await s.JournalLine.filter({ journal_id: f.exchange.journal_id }), before.JournalLine.filter(row => row.journal_id === f.exchange.journal_id));
    for (const row of priorCups) assert.deepEqual(await s.StockBalance.get(row.id), row);
    const priorCupMoves = before.StockMovement.filter(row => row.product_id === f.cup.id);
    for (const row of priorCupMoves) assert.deepEqual(await s.StockMovement.get(row.id), row);
    const currentCups = (await s.StockBalance.filter({ product_id: f.cup.id })).filter(row => !priorCups.some(prior => prior.id === row.id));
    assert.deepEqual(currentCups.map(row => [row.quantity, row.total_value, row.warehouse_id, row.qc_status]),
      recovered ? [[scenario.returnedCups, recovered, f.warehouse.id, 'approved']] : []);
    const newCups = await s.StockMovement.filter({ document_type: 'OutletExpiryReceipt', document_id: record.id });
    assert.deepEqual(newCups.map(row => [row.product_id,row.quantity,row.total_value,row.destination_warehouse_id]),
      recovered ? [[f.cup.id,scenario.returnedCups,recovered,f.warehouse.id]] : []);
    const history = await promotionExchangeReport(f.client, manager, { from: date, to: date });
    const historicalReturn = history.records.find(row => row.kind === 'return' && row.id === record.id);
    assert.deepEqual([historicalReturn.reference, historicalReturn.value, historicalReturn.journal_id], [body.reference, original - recovered, record.journal_id]);
    assert.ok(history.records.some(row => row.kind === 'exchange' && row.id === f.exchange.id));
    assert.equal((await point()).products.find(row => row.id === productId)?.available_quantity || 0, 0);
    const posted = structuredClone(f.rows);
    const duplicate = await post(body);
    assert.equal(duplicate.reused, true);
    assert.equal(duplicate.record.id, record.id);
    await assert.rejects(post({ ...body, reference: 'TEST-EXHAUSTED', requestKey: crypto.randomUUID() }));
    assert.deepEqual(f.rows, posted);
  });
}
