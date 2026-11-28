import test from 'node:test';
import assert from 'node:assert/strict';
import { date, fixture, user } from './helpers/cashier.mjs';
import { outletExpiryPoints, outletExpiryPoint } from '../src/server/domain/outlet-expiry-points.js';
import { outletExpiryWorkspace } from '../src/server/domain/outlet-expiry-workspace.js';

test('the customer dropdown groups both kinds of branch by customer id, preserving the precise return destination', async () => {
  const { rows, entities } = await fixture();
  rows.Customer.splice(0, rows.Customer.length,
    {id: 'a', business_name: 'Retail', customer_number: 'RT-1', contact_person: 'Internal contact'},
    {id: 'a-west', business_name: 'West', parent_id: 'a'},
    {id: 'b', business_name: 'Retail', customer_number: 'RT-2'},
    {id: 'b-west', business_name: 'West', parent_id: 'b'},
    {id: 'removed', business_name: 'Removed', customer_removed_at: date},
    {id: 'inactive', business_name: 'Inactive', is_active: false},
    {id: 'detached', business_name: 'Detached', parent_id: 'inactive'},
    {id: 'orphan', business_name: 'Orphan', parent_id: 'missing'},
  );
  rows.CustomerLocation.push(
    {id: 'a-west', name: 'West', customer_id: 'a'},
    {id: 'a-west-door', name: 'Kitchen', customer_id: 'a-west'},
    {id: 'b-west-door', name: 'Kitchen', customer_id: 'b-west'},
    {id: 'hidden', name: 'Generated shelf', customer_id: 'a-west', customer_reporting_point: true},
    {id: 'removed-door', name: 'Removed kitchen', customer_id: 'removed'},
    {id: 'closed-door', name: 'Closed kitchen', customer_id: 'a', is_active: false},
  );
  const points = await outletExpiryPoints(entities);
  const group = id => points.filter(p => p.group_id === id).map(p => p.key).sort();
  assert.deepEqual(group('a'), ['customer:a', 'customer:a-west', 'location:a-west', 'location:a-west-door']);
  assert.deepEqual(group('b'), ['customer:b', 'customer:b-west', 'location:b-west-door']);
  for (const point of points.filter(p => ['a','b'].includes(p.group_id))) {
    assert.equal(point.group_name, 'Retail');
    assert.equal(point.group_number, point.group_id === 'a' ? 'RT-1' : 'RT-2');
    assert.equal(Object.hasOwn(point, 'contact_person'), false);
    const destination = await outletExpiryPoint(entities, point.key);
    assert.equal(destination.customer_id, point.customer_id);
    assert.equal(destination.location_id, point.location_id);
  }
  assert.equal(points.find(p => p.key === 'customer:a-west').customer_id, 'a-west');
  assert.equal(points.find(p => p.key === 'location:a-west').customer_id, 'a');
  assert.equal(points.find(p => p.key === 'location:a-west-door').customer_id, 'a-west');
  assert.deepEqual(group('orphan'), ['customer:orphan']);
  assert.deepEqual(group('detached'), ['customer:detached']);
  assert.equal(points.length, 9);
});

test('the public shelf catalogue returns the selected branch’s product photos and card details with its own return limits', async () => {
  const {rows, entities, client} = await fixture();
  await entities.Employee.update('cashier', {role: 'warehouse_manager', assigned_role: 'accountant', allowed_modules: ['accounting']});
  const shelf = await entities.CustomerLocation.create({name: 'East', customer_id: 'customer-a'});
  const empty = await entities.CustomerLocation.create({name: 'West', customer_id: 'customer-a'});
  const product = await entities.Product.update('product-a', {
    image_url: '/images/citron.jpg', sku: 'CIT500', flavor: 'Citron', size: '500 g',
    product_family: 'Brassé', standard_cost: 123, selling_price: 456,
  });
  const order = await entities.SalesOrder.create({customer_id: 'customer-a', location_id: shelf.id, status: 'delivered', delivery_date: date, order_number:'DEMO-ORDER'});
  rows.SalesOrderLine.push({id: 'delivery-line', order_id: order.id, product_id: product.id, delivered_quantity: 4});
  const workspace = location => outletExpiryWorkspace(client, user, {date, pointKey: 'location:' + location.id});
  const east = await workspace(shelf);
  const details = await outletExpiryWorkspace(client, user, {date, pointKey:'location:' + shelf.id, pointDetailsOnly:true});
  assert.equal(Object.hasOwn(details, 'points'), false);
  assert.deepEqual(details.products, east.products);
  assert.equal(east.products.length, 1);
  const item = east.products[0];
  for (const field of ['id', 'image_url', 'sku', 'flavor', 'size', 'product_family']) assert.equal(item[field], product[field], field);
  assert.equal(item.shelf_quantity, 4);
  assert.equal(item.available_quantity, 0); // Legacy delivery without posted sale cost.
  assert.deepEqual(item.cost_review,{reference:'DEMO-ORDER',date,journal_id:''});
  for (const field of ['standard_cost', 'selling_price', 'components', 'inventory_account_id']) assert.equal(Object.hasOwn(item, field), false);
  assert.deepEqual((await workspace(empty)).products, []);
});
