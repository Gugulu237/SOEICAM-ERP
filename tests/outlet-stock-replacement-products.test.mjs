import test from 'node:test';
import assert from 'node:assert/strict';
import { outletStockSnapshot } from '../src/server/domain/outlet-stock.js';

const date = '2026-11-24';
const point = { id: 'branch-a', customer_id: 'customer' };
const products = ['returned', 'fresh'].map(id => ({ id, name: id, inventory_type: 'finished_product' }));
const record = {
  id: 'exchange', record_type: 'field_expired_return', customer_id: point.customer_id, location_id: point.id,
  product_id: 'returned', quantity: 2, collection_warehouse_id: 'quarantine', replacement_warehouse_id: 'finished',
  exchange_packaging_replacement_product_id: 'fresh', exchange_packaging_replacement_quantity: 4,
};
const freshIssue = {
  id: 'release-1', document_type: 'SpoilageRecord', document_id: record.id, movement_type: 'promotional_issue', movement_date: date,
  product_id: 'fresh', status: 'approved', source_warehouse_id: 'finished', lot_number: 'lot-a', quantity: 1,
};
const collection = {
  id: 'collection', document_type: 'SpoilageRecord', document_id: record.id, movement_type: 'customer_return', movement_date: date,
  product_id: 'returned', status: 'approved', destination_warehouse_id: 'quarantine', quantity: 2,
};

function snapshot(movements, expiredReturns = [record], location = point, asOf = date) {
  return outletStockSnapshot(location, asOf, {
    products, movements, expiredReturns,
    orders: [{ id: 'first-sale', customer_id: point.customer_id, location_id: point.id, status: 'delivered', delivery_date: '2026-11-20' }],
    orderLines: [{ order_id: 'first-sale', product_id: 'returned', delivered_quantity: 5 }],
  }, { expiryHistory: true });
}

test('a different replacement SKU credits only its actual issues and retains the lots on the returnable shelf', () => {
  const moves = [collection, freshIssue, { ...freshIssue, id: 'release-2', quantity: 2 },
    { ...freshIssue, id: 'release-3', lot_number: 'lot-b' }, { ...freshIssue, id: 'other-sku', product_id: 'returned' },
    { ...freshIssue, id: 'degustation', document_type: 'Degustation' }, { ...freshIssue, id: 'other-origin', source_warehouse_id: 'other' },
    { ...freshIssue, id: 'pending', status: 'pending' }];
  const stock = snapshot(moves);
  assert.deepEqual(stock.products.map(p => [p.id, p.display_quantity, p.expiry_quantity_ceiling]),
    [['fresh', 4, 4], ['returned', 3, 3]]);
  const replacement = stock.deliveries.find(d => d.replacement);
  assert.deepEqual(replacement.lines.map(l => [l.product_id, l.lot_number, l.quantity]),
    [['fresh', 'lot-a', 3], ['fresh', 'lot-b', 1]]);
  assert.deepEqual(stock.physical_returns.map(r => [r.product_id, r.quantity]), [['returned', 2]]);
  assert.equal(snapshot(moves, [record], point, '2026-11-23').products.length, 1);
});

test('same-product historic replacements and branch ownership are preserved', () => {
  const sameProduct = { ...record };
  delete sameProduct.exchange_packaging_replacement_product_id;
  delete sameProduct.exchange_packaging_replacement_quantity;
  const issued = { ...freshIssue, product_id: 'returned', quantity: 2 };
  assert.equal(snapshot([collection, issued], [sameProduct]).products[0].expiry_quantity_ceiling, 5);
  for (const other of [{ ...point, id: 'branch-b' }, { ...point, customer_id: 'other-customer' }]) {
    assert.deepEqual(snapshot([collection, freshIssue], [record], other).products, []);
  }
  assert.equal(snapshot([collection]).deliveries.some(d => d.replacement), false);
});
