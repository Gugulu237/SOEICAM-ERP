import test from 'node:test';
import assert from 'node:assert/strict';
import {documentPeriodMetadata, inDocumentPeriod, partyStatementPeriod} from '../src/lib/party-statement-period.js';

const transactions = [
  {date:'2026-12-01', charge:0, credit:60},
  {date:'2026-11-30', charge:0, credit:20},
  {date:'2026-10-01', charge:100, credit:0},
  {date:'2026-11-01', charge:40, credit:0},
  {date:'2026-10-31', charge:0, credit:15},
];
const november = {from:'2026-11-01', to:'2026-11-30'};

test('one business-date interval selects both boundary documents and supplies the export dates', () => {
  assert.deepEqual(transactions.filter(row => inDocumentPeriod(row.date, november)).map(row => row.date), ['2026-11-30','2026-11-01']);
  assert.deepEqual(documentPeriodMetadata(november), [['From','2026-11-01'],['To','2026-11-30']]);
  assert.equal(inDocumentPeriod(null, november), false);
  assert.equal(inDocumentPeriod(null, {}), true);
});

test('charges and payments before the period form opening, and later payments do not reduce closing', () => {
  const statement = partyStatementPeriod(transactions, november);
  assert.equal(statement.opening, 85);
  assert.deepEqual(statement.rows.map(row => [row.date, row.balance]), [['2026-11-01',125],['2026-11-30',105]]);
  assert.equal(statement.closing, 105);
  const quiet = partyStatementPeriod(transactions, {from:'2026-11-02', to:'2026-11-29'});
  assert.deepEqual(quiet, {opening:125, closing:125, rows:[], undated:0});
});

test('open endpoints, all dates, and missing accounting dates retain their distinct meanings', () => {
  const rows = [...transactions, {date:null, charge:50, credit:0}];
  const all = partyStatementPeriod(rows);
  assert.equal(all.rows.length, 6);
  assert.equal(all.closing, 95);
  const through = partyStatementPeriod(rows, {to:'2026-10-31'});
  assert.equal(through.opening, 0);
  assert.equal(through.closing, 85);
  assert.equal(through.undated, 1);
  const from = partyStatementPeriod(rows, {from:'2026-12-01'});
  assert.equal(from.opening, 105);
  assert.equal(from.closing, 45);
  assert.equal(from.undated, 1);
  assert.deepEqual(documentPeriodMetadata({}), [['Period','All recorded dates']]);
});
