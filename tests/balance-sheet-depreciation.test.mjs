import test from 'node:test';
import assert from 'node:assert/strict';
import {financialPosition} from '../src/lib/financial-position.js';
import {fixedAssetPosition} from '../src/lib/balance-sheet-depreciation.js';

const assets = [
  {id:'van', asset_account_id:'vehicles', accum_dep_account_id:'contra'},
  {id:'cold', asset_account_id:'equipment', accum_dep_account_id:'contra'},
];
const dep = {id:'D1', asset_id:'van', journal_id:'charge', amount:25};
const accounts = ['vehicles','equipment','contra','cash'].map(id => ({id, name:id, account_number:id, account_type:'asset'}));
const journals = [
  {id:'charge', source_document_type:'DepreciationEntry', source_document_id:'D1', entry_date:'2025-05-31'},
  {id:'adjust', source_document_type:'Manual', entry_date:'2025-05-31'},
  {id:'next', source_document_type:'DepreciationEntry', source_document_id:'D2', entry_date:'2025-06-30'},
  {id:'dispose', source_document_type:'AssetDisposal', source_document_id:'disposal-van', entry_date:'2025-07-01'},
];
const journalsById = Object.fromEntries(journals.map(row=>[row.id,{...row,status:'posted'}]));
const entries = [dep,{id:'D2', asset_id:'cold',journal_id:'next', amount:40}];
const lines = [{journal_id:'charge',credit:25},{journal_id:'adjust',credit:8},{journal_id:'next',credit:40},{journal_id:'dispose',debit:25}].map(l=>({...l,account_id:'contra'}));
const register = {assets,entries,journalsById,lines};

test('shared depreciation is assigned to the correct fixed asset accounts as of the statement date', () => {
  for (const [date, vehicleCost, amount, vehicleDep, fridgeDep] of [
    ['2025-05-30',200,0,0,0],['2025-05-31',200,33,25,0],['2025-06-30',200,73,25,40],['2025-07-01',0,48,0,40],
  ]) {
    const p = financialPosition(accounts,{vehicles:{debit:vehicleCost},equipment:{debit:500},contra:{credit:amount},cash:{debit:75}});
    const result = fixedAssetPosition(p,register,date);
    assert.equal(result.rows.find(r=>r.account.id==='vehicles')?.net ?? 0,vehicleCost-vehicleDep);
    assert.equal(result.rows.find(r=>r.account.id==='equipment').net,500-fridgeDep);
    assert.equal(result.rows.find(r=>r.unallocated)?.depreciation ?? 0,amount?8:0);
    assert.equal(result.controls[0].amount,-amount || 0);
    assert.equal(result.net+result.otherAssets[0].amount,p.totalAssets);
  }
});

test('a shared opening journal and its dated reversal retain the original per-asset allocation', () => {
  const assetsAtOpening = assets.map((a,i)=>({...a,opening_batch_id:'batch',journal_id:'open',accumulated_depreciation:[30,40][i]}));
  const journalsById = {open:{id:'open',entry_date:'2025-01-01',status:'reversed',source_document_type:'OpeningBalances'},
    reversal:{id:'reversal',entry_date:'2025-02-01',status:'posted',reversal_of:'open'}};
  const ledger = {assets:assetsAtOpening,entries:[],journalsById,lines:[{journal_id:'open',account_id:'contra',credit:70},{journal_id:'reversal',account_id:'contra',debit:70}]};
  const p = amount=>financialPosition(accounts,{vehicles:{debit:100},equipment:{debit:100},contra:{credit:amount}});
  const opening = fixedAssetPosition(p(70),ledger,'2025-01-31');
  assert.deepEqual(opening.rows.map(r=>r.net).sort(),[60,70]);
  assert.equal(fixedAssetPosition(p(0),ledger,'2025-02-01').depreciation,0);
});
