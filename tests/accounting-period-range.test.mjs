import test from 'node:test';
import assert from 'node:assert/strict';
import {accountingPeriodRange,adjacentAccountingRange} from '../src/lib/accounting-period.js';
import {businessDate} from '../src/lib/business-date.js';

test('explicit month and year selections cover their complete calendar boundaries', () => {
  for (const [month,lastDay] of [['2024-02',29],['2025-02',28],['2000-02',29],['2100-02',28],['2026-11',30],['2026-12',31]]) {
    assert.deepEqual(accountingPeriodRange({mode:'month',month}),{from:month+'-01',to:month+'-'+lastDay});
  }
  assert.deepEqual(accountingPeriodRange({mode:'year',year:'2024'}),{from:'2024-01-01',to:'2024-12-31'});
  assert.deepEqual(accountingPeriodRange({mode:'year',year:2026}),{from:'2026-01-01',to:'2026-12-31'});
});

test('Cameroon business date changes the calendar selection at local midnight on New Year', () => {
  const now = new Date('2026-12-31T23:00:00.000Z');
  const previous = businessDate(new Date(now.getTime() - 1)), today = businessDate(now);
  assert.equal(accountingPeriodRange({mode:'month',month:previous.slice(0,7)}).to,'2026-12-31');
  assert.equal(accountingPeriodRange({mode:'year',year:today.slice(0,4)}).from,'2027-01-01');
});

test('custom ranges preserve their exact inclusive dates and reject incomplete or invalid input', () => {
  for (const [from,to] of [['2024-02-29','2024-02-29'],['2025-12-29','2026-01-02']]) {
    assert.deepEqual(accountingPeriodRange({mode:'custom',from,to}),{from,to});
  }
  for (const input of [
    {mode:'custom',from:'',to:'2026-02-28'},
    {mode:'custom',from:'2026-03-01',to:'2026-02-28'},
    {mode:'custom',from:'2026-02-29',to:'2026-03-01'},
    {mode:'custom',from:'2026-03-01T22:00:00Z',to:'2026-03-02'},
    {mode:'month',month:'2026-13'}, {mode:'month',month:'2026-2'},
    {mode:'year',year:'20'}, {mode:'year',year:'0000'}, {mode:'year',year:'2026-01'},
  ]) assert.equal(accountingPeriodRange(input),null);
});

test('journal filters can keep all dates or either existing open boundary', () => {
  const options = {allowOpenEnded:true};
  for (const [from,to] of [['',''],['','2025-12-31'],['2026-01-01','']]) {
    assert.deepEqual(accountingPeriodRange({mode:'custom',from,to},options),{from,to});
  }
  assert.equal(accountingPeriodRange({mode:'custom',from:'bad',to:''},options),null);
});

test('adjacent exact periods stay inclusive at leap years and stop at either end of the date domain',()=>{
  assert.deepEqual(adjacentAccountingRange('2024-02-28','2024-03-01',1),{from:'2024-03-02',to:'2024-03-04'});
  assert.deepEqual(adjacentAccountingRange('2024-01-01','2024-01-01',-1),{from:'2023-12-31',to:'2023-12-31'});
  assert.equal(adjacentAccountingRange('0001-01-01','0001-01-01',-1),null);
  assert.equal(adjacentAccountingRange('9999-12-31','9999-12-31',1),null);
  assert.equal(adjacentAccountingRange('2024-02-29','',1),null);
});
