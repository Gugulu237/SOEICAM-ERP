import {fixtureSaleSlip} from './helpers/sale-slip.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, date, user as seller } from './helpers/cashier.mjs';
import { salesOrderAction } from '../src/server/domain/sales-orders.js';
import { outletExpiryWorkspace } from '../src/server/domain/outlet-expiry-workspace.js';
import { recordOutletExpiryReceipt } from '../src/server/domain/outlet-expiry-receipts.js';
import { promotionExchangeReport } from '../src/server/domain/promotion-exchange-report.js';
import { recordOutletReplacementDelivery } from '../src/server/domain/outlet-replacement-fulfillment.js';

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
  const sale = await order({ paymentType: 'credit', expectedTotal: sold * 500, receiptFileUris: fixtureSaleSlip(manager.id),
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
  return { ...env, s, warehouse, cup, packaging, sale, exchange, issue, expense, stock };
}

test('a deferred replacement returns to its sales point and can itself expire at its own posted lot cost', async () => {
  const f = await priorExchange({ priorRecovery: true, ordinaryUnits: 0 });
  const pointKey = 'customer:' + customerId;
  const shelf = async () => (await outletExpiryWorkspace(f.client, manager, { pointKey, date })).products.find(p => p.id === productId);
  const collect = (quantity, due, reference) => recordOutletExpiryReceipt(f.client, manager, {
    customerId, date, reference, requestKey: crypto.randomUUID(),
    lines: [{ product_id: productId, quantity, replacement_due_quantity: due, recovered: [] }],
  });
  const { record: initial } = await collect(2, 2, 'LATER-OWED');
  assert.equal((await shelf())?.available_quantity || 0, 0);
  const cost = 88.55;
  const balance = await f.stock(2, cost, 'FRESH-ON-NEXT-SUPPLY');
  const { id, lines } = await recordOutletReplacementDelivery(f.client, manager, {
    requestKey: crypto.randomUUID(), pointKey, reference: 'NEXT-DELIVERY',
    lines: [{ receipt_line_id: initial.lines[0].spoilage_id, quantity: 2 }],
  });
  assert.equal((await f.s.StockBalance.get(balance.id))?.quantity || 0, 0);
  assert.equal((await shelf())?.available_quantity, 2);
  const supplied = await f.s.SpoilageRecord.get(lines[0].id);
  assert.equal(supplied.outlet_replacement_batch_id, id);
  const audit = await f.s.AuditLog.get(id);
  await f.s.AuditLog.update(id, { outlet_replacement_checksum: 'changed' });
  assert.equal((await shelf())?.available_quantity, 0, 'a changed batch cannot support another cost posting');
  await f.s.AuditLog.update(id, { outlet_replacement_checksum: audit.outlet_replacement_checksum });
  const original = await f.s.SpoilageRecord.get(initial.lines[0].spoilage_id);
  await f.s.SpoilageRecord.update(original.id, { point_key: 'location:another-branch' });
  const disputed = await shelf();
  assert.equal(disputed.shelf_quantity - disputed.available_quantity, 2, 'a receipt belonging to a different point cannot substantiate the new delivery');
  await f.s.SpoilageRecord.update(original.id, { point_key: pointKey });
  const priorStock = await f.s.StockMovement.list(), priorSales = await f.s.Invoice.list(), priorPackaging = await f.s.Account.get(f.packaging.id);
  const { record: next } = await collect(1, 0, 'RE-RETURN');
  assert.equal(next.original_cost, cost);
  const [allocation] = next.lines[0].cost_allocations;
  assert.deepEqual([allocation.source_type, allocation.source_id, allocation.journal_id, allocation.lot_number, allocation.value],
    ['SpoilageRecord', supplied.id, supplied.journal_id, 'FRESH-ON-NEXT-SUPPLY', cost]);
  const posted = await f.s.JournalLine.filter({ journal_id: next.journal_id });
  assert.ok(posted.some(l => l.account_id === allocation.basis_account_id && l.credit === cost));
  assert.ok(posted.some(l => l.account_id === next.loss_account_id && l.debit === cost));
  assert.equal((await shelf())?.available_quantity, 1);
  assert.deepEqual(await f.s.StockMovement.list(), priorStock);
  assert.deepEqual(await f.s.Invoice.list(), priorSales);
  assert.deepEqual(await f.s.Account.get(f.packaging.id), priorPackaging);
});

test('period history groups a multi-receipt replacement delivery once and only its seller sees personal quantities', async () => {
  const f = await priorExchange({ priorRecovery:true, ordinaryUnits:0 });
  const labels = ['HISTORY-RETURN-1','HISTORY-RETURN-2'], requested = [];
  for (const reference of labels) {
    const {record} = await recordOutletExpiryReceipt(f.client,manager,{customerId,date,reference,requestKey:crypto.randomUUID(),
      lines:[{product_id:productId,quantity:1,replacement_due_quantity:1,recovered:[]}]});
    requested.push({receipt_line_id:record.lines[0].spoilage_id,quantity:1});
  }
  await f.stock(2,51.25,'FRESH-HISTORY');
  await f.s.Employee.update('cashier',{role:'employee',allowed_modules:['sales'],status:'active'});
  const batch = await recordOutletReplacementDelivery(f.client,seller,{pointKey:'customer:'+customerId,requestKey:crypto.randomUUID(),
    reference:'SUPPLY-SLIP',lines:requested});
  const report = (actor,day=date) => promotionExchangeReport(f.client,actor,{from:day,to:day});
  const group = r => r.records.filter(item=>item.source==='replacement_delivery');
  const managerRecords = await report(manager), items = group(managerRecords);
  assert.equal(items.length,1);
  const [row] = items;
  assert.deepEqual([row.id,row.kind,row.quantity,row.value,row.reference,row.date,row.employee_id],[batch.id,'exchange',2,102.5,'SUPPLY-SLIP',date,'cashier']);
  assert.deepEqual(row.lines.map(l=>l.return_reference).sort(),labels);
  assert.deepEqual(row.lines.map(l=>l.value),[51.25,51.25]);
  assert.equal(new Set(row.lines.map(l=>l.journal_id)).size,2);
  assert.ok(row.lines.every(l=>l.journal_number && !l.recovered && !l.replacement_quantity));
  assert.equal(managerRecords.records.filter(r=>r.kind==='return').length,2);
  const personal = group(await report(seller));
  assert.equal(personal.length,1); assert.equal(personal[0].quantity,2); assert.equal(personal[0].value,null);
  assert.doesNotMatch(JSON.stringify(personal),/journal_|51\.25|102\.5/);
  const colleague={id:'another-login',role:'user'};
  await f.s.Employee.create({user_id:colleague.id,role:'employee',allowed_modules:['sales'],status:'active'});
  assert.deepEqual(group(await report(colleague)),[]);
  assert.deepEqual(group(await report(manager,'2000-01-01')),[]);
  await f.s.JournalEntry.update(row.lines[1].journal_id,{status:'reversed'});
  await assert.rejects(report(manager),{status:409});
});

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
    const [recoveryAccount] = await s.Account.filter({ name: 'Recovered Packaging' });
    if (recovered) expected.push([recoveryAccount.id, recovered, 0]);
    if (paidCost) expected.push(['cogs', 0, paidCost]);
    assert.deepEqual(journal.map(row => [row.account_id, row.debit, row.credit]).sort(), expected.sort());
    assert.equal((await s.Account.get(f.expense.id)).balance, f.expense.balance - replacementCost);
    assert.equal((await s.Account.get('cogs')).balance, before.Account.find(row => row.id === 'cogs').balance - paidCost);
    assert.equal((await s.Account.get(f.packaging.id)).balance, 0);
    assert.equal(recoveryAccount?.balance || 0, (scenario.priorRecovery ? 2 * cupUnitCost : 0) + recovered);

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
