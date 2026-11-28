import {test} from 'node:test';
import assert from 'node:assert/strict';
import {promotionCustomerSummary} from '../src/lib/promotion-customer-summary.js';

const receipt = {
  id: 'r1', kind: 'return', date: '2026-11-12',
  customer_id: 'branch-east', customer_name: 'East', group_id: 'chain', group_name: 'Example',
  value: 412.5, quantity: 6, original_cost: 450, recovered_value: 37.5,
  lines: [{product_name:'Strawberry', quantity:4}, {product_name:'Nature', quantity:2}],
};
const tasting = {
  ...receipt, kind: 'degustation', customer_id: 'chain', location_name: 'West', date: '2026-11-01',
  employee_id: 'staff1', value: 10.11, quantity: 2,
};
const exchange = {
  ...receipt, id: 'x1', kind: 'exchange', date: '2026-11-30', customer_id: 'branch-west',
  employee_id: 'staff2', employee_match_ids: ['staff2', 'user2'], value: 20.22, quantity: 1,
};
const other = {...tasting, id:'t2', customer_id:'another', customer_name:'Example', group_id:'', group_name:'', value:110, quantity:3};
const options = {from:'2026-11-01', to:'2026-11-30', costsVisible:true};

test('period report combines branches under their customer, retaining source details and counting each receipt once', () => {
  const {groups, totals} = promotionCustomerSummary([
    tasting, receipt, other, exchange, receipt,
    {...receipt, id:'yesterday', date:'2026-10-31'}, {...receipt, id:'tomorrow', date:'2026-12-01'},
  ], options);
  assert.deepEqual(groups.map(row => [row.key, row.customer_name, row.value]), [
    ['customer:chain', 'Example', 442.83], ['customer:another', 'Example', 110],
  ]);
  assert.deepEqual(groups[0].records.map(row => row.kind), ['exchange', 'return', 'degustation']);
  assert.equal(groups[0].records[1].lines.length, 2);
  assert.equal(groups[0].records[1].recovered_value, 37.5);
  assert.deepEqual(groups[0].totals.return, {count:1, quantity:6, value:412.5});
  assert.deepEqual(totals.all, {count:4, quantity:12, value:552.83});
});

test('filters use the same customer identity for parent and branch rows and include both period boundaries', () => {
  const rows = [tasting, receipt, exchange, other];
  const forChain = promotionCustomerSummary(rows, {...options, customerId:'customer:chain', kind:'degustation'});
  assert.deepEqual(forChain.totals.all, {count:1, quantity:2, value:10.11});
  const lastDay = promotionCustomerSummary(rows, {...options, from:'2026-11-30', customerId:'chain', employeeId:'user2'});
  assert.deepEqual(lastDay.groups[0].records, [exchange]);
  assert.deepEqual(lastDay.totals.return, {count:0, quantity:0, value:0});
});

test('unassigned tastings share one selectable bucket. Unknown values are withheld without losing known subtotals', () => {
  const anonymous = {...tasting, group_id:'', group_name:'', customer_id:'', customer_name:''};
  const missing = {...anonymous, id:'t4', quantity:null, value:null};
  const rows = [other, anonymous, missing, {...exchange, value:'', group_id:'', customer_id:'', customer_name:'Historic name only'}];
  const {groups, totals} = promotionCustomerSummary(rows, options);
  assert.deepEqual(groups.map(row => row.key), ['customer:another', 'unassigned']);
  assert.equal(groups[1].customer_name, '');
  assert.deepEqual(groups[1].totals.all, {count:3, quantity:null, value:null});
  assert.equal(totals.all.value, null);
  assert.deepEqual(promotionCustomerSummary(rows, {...options, customerId:'unassigned'}).groups.map(row => row.key), ['unassigned']);
  const redacted = promotionCustomerSummary([other], {...options, costsVisible:false});
  assert.deepEqual(redacted.groups[0].totals.degustation, {count:1, quantity:3, value:null});
});

test('sums decimal values and fractional units without rounding drift. Invalid amounts never appear as zero', () => {
  const {totals} = promotionCustomerSummary([
    {...tasting, value:0.1, quantity:'0.1'}, {...tasting, id:'t2', value:'0.20', quantity:'0.03'},
    {...tasting, id:'t3', value:0, quantity:'0.002'},
  ], options);
  assert.deepEqual(totals.all, {count:3, quantity:0.132, value:0.3});
  for (const invalid of [null, undefined, '', 'not a cost', false, Infinity, -10, 0.001]) {
    const damaged = promotionCustomerSummary([{...receipt, value:invalid}], options);
    assert.equal(damaged.totals.all.value, null);
  }
});
