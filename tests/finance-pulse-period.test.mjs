import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {matches} from './helpers/commercial-supply.mjs';

test('Finance Pulse pages through the selected period and keeps the current cash balance', async () => {
  const output = await build({
    entryPoints: ['src/lib/finance-pulse.js'], bundle: true, write: false, format: 'esm', platform: 'node',
    plugins: [{name: 'local-entity-fixture', setup(builder) {
      builder.onResolve({filter: /^@\/api\/erpClient$/}, () => ({path: 'client', namespace: 'fixture'}));
      builder.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: 'export const erp=globalThis.financePulseFixture;'}));
    }}],
  });
  const invoices = Array.from({length: 1001}, () => ({invoice_date:'2024-02-29', status:'posted', total:10}));
  const stores = {
    Invoice: [...invoices, {invoice_date:'2024-03-01', total:99}, {invoice_date:'2024-02-29', total:99, status:'draft'}],
    TreasuryAccount: [{is_active:true, balance:21}], TreasuryTransaction: [],
    StockMovement: [
      {movement_type:'expiry', movement_date:null, created_date:'2024-02-28T23:00:00.000Z', total_value:4},
      {movement_type:'expiry', movement_date:'', created_date:'2024-02-29T23:00:00.000Z', total_value:11},
      {movement_type:'damage', movement_date:'2024-03-01', created_date:'2024-02-29T10:00:00.000Z', total_value:12},
    ],
  };
  const entities = Object.fromEntries(Object.entries(stores).map(([name, records]) => [name, {
    filter(query, {cursor = '0', limit}) {
      const matching = records.filter(row => matches(row, query));
      const start = Number(cursor), next = start + limit;
      return {items:matching.slice(start,next), has_more:next < matching.length, next_cursor:String(next)};
    },
  }]));
  globalThis.financePulseFixture = {entities};
  try {
    const report = await import('data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].contents).toString('base64'));
    assert.deepEqual(report.pulsePreset('week', '2025-01-01'), {from:'2024-12-30', to:'2025-01-01'});
    const data = await report.getFinancePulse({from:'2024-02-29', to:'2024-02-29'}, {includePurchases:false});
    assert.equal(data.salesCount, 1001);
    assert.equal(data.sales, 10010);
    assert.equal(data.spoilage, 4);
    assert.equal(data.cashTotal, 21);
  } finally {
    delete globalThis.financePulseFixture;
  }
});
