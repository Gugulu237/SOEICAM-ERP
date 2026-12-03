import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {accountingPeriodRange} from '../src/lib/accounting-period.js';

const require = createRequire(import.meta.url);
const bundle = await build({
  entryPoints:['src/lib/expense-register.js'], bundle:true, platform:'node', format:'cjs', write:false,
  plugins:[{name:'offline-expense-register', setup(build) {
    build.onResolve({filter:/^@\/api\/erpClient$/}, () => ({path:'erp', namespace:'fixture'}));
    build.onLoad({filter:/.*/, namespace:'fixture'}, () => ({contents:'export const erp = {entities:{}};'}));
  }}],
});
const fixture = {exports:{}};
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(require, fixture, fixture.exports);
const {buildQuery, presetRange} = fixture.exports;

test('expense register and report quick periods retain to-date and prior-month boundaries', () => {
  assert.deepEqual(presetRange('last_month','2027-01-03'), {from:'2026-12-01',to:'2026-12-31'});
  assert.deepEqual(presetRange('last_month','2028-03-01'), {from:'2028-02-01',to:'2028-02-29'});
  assert.deepEqual(presetRange('quarter','2026-12-03'), {from:'2026-10-01',to:'2026-12-03'});
  assert.deepEqual(presetRange('year','2026-12-03'), {from:'2026-01-01',to:'2026-12-03'});
  assert.deepEqual(presetRange('all','2026-12-03'), {from:'',to:''});
});

test('expense date selections filter actual transaction dates inclusively alongside the account', () => {
  const range = accountingPeriodRange({mode:'month',month:'2028-02'});
  assert.deepEqual(buildQuery({...range,accountId:'bank'}), {
    transaction_type:'expense', treasury_account_id:'bank', transaction_date:{$gte:'2028-02-01',$lte:'2028-02-29'},
  });
  assert.deepEqual(buildQuery({from:'2026-11-29',to:'2026-12-02'}).transaction_date, {$gte:'2026-11-29',$lte:'2026-12-02'});
  assert.deepEqual(buildQuery({to:'2026-11-30'}).transaction_date, {$lte:'2026-11-30'});
  assert.equal(buildQuery({}).transaction_date, undefined);
});
