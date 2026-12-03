import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveredPackagingAccount} from '../src/server/domain/recovered-packaging-account.js';
import {preparePostingRule} from '../src/server/domain/posting-rule-definition.js';

function fixture(seed = {}) {
  const rows = {Account:[], PostingRule:[], TreasuryAccount:[], ...structuredClone(seed)};
  const stores = Object.fromEntries(Object.entries(rows).map(([name, data]) => [name, {
    get:async id => data.find(row => row.id === id),
    filter:async (criteria, sort, limit, skip) => data.filter(row =>
      Object.entries(criteria).every(([key, value]) => row[key] === value)).slice(skip, skip + limit),
    create:async row => { data.push(row); return row; },
  }]));
  return {rows, stores};
}

const parent = {id:'parent', name:'Inventory Assets', account_type:'asset', normal_balance:'debit', is_posting:false};
const recycled = {id:'recycled', parent_id:'parent', account_number:'1351', name:'Recycled Packaging',
  account_type:'asset', normal_balance:'debit', is_posting:true, is_active:true, currency:'XAF'};
const rule = {id:'configured', rule_key:'recovered_packaging_inventory', account_id:'recycled', is_active:true};

test('the first recovery adds a posting child to Inventory Assets and subsequent recoveries reuse it', async () => {
  const ordinary = {id:'raw', account_number:'1310', name:'Raw Materials & Packaging Inventory', account_type:'asset', normal_balance:'debit'};
  const {rows, stores} = fixture({Account:[ordinary]});
  const account = await recoveredPackagingAccount(stores);
  assert.deepEqual(rows.Account[0], ordinary);
  assert.equal(rows.Account.length, 3);
  const parentAccount = rows.Account.find(row => row.id === account.parent_id);
  assert.equal(parentAccount.name, 'Inventory Assets');
  assert.equal(parentAccount.is_posting, false);
  assert.equal(account.name, 'Recovered Packaging');
  assert.equal(account.financial_statement, 'balance_sheet');
  assert.equal(account.is_posting, true);
  assert.equal(rows.PostingRule[0].account_id, account.id);
  const afterFirst = structuredClone(rows);
  assert.deepEqual(await recoveredPackagingAccount(stores), account);
  assert.deepEqual(rows, afterFirst);
});

test('an existing recycled packaging subaccount is retained with its original account number and balance', async () => {
  const seed = {Account:[parent, {...recycled, balance:234}], PostingRule:[rule]};
  const {rows, stores} = fixture(seed);
  const before = structuredClone(rows);
  assert.deepEqual(await recoveredPackagingAccount(stores), seed.Account[1]);
  assert.deepEqual(rows, before);
});

test('a misconfigured or ambiguous recovery account cannot receive inventory', async () => {
  const seed = {Account:[parent, recycled], PostingRule:[rule]};
  for (const overrides of [
    {Account:[parent, {...recycled, parent_id:'other'}]},
    {Account:[parent, {...recycled, currency:'USD'}]},
    {Account:[parent, {...recycled, is_control_account:true}]},
    {Account:[parent, {...recycled, is_posting:false}]},
    {Account:[parent, recycled, {...recycled, id:'duplicate'}]},
    {PostingRule:[{...rule, account_id:'raw-materials'}]},
    {PostingRule:[{...rule, is_active:false}]},
    {TreasuryAccount:[{id:'till', gl_account_id:'recycled'}]},
  ]) {
    const {stores, rows} = fixture({...seed, ...overrides});
    const before = structuredClone(rows);
    await assert.rejects(recoveredPackagingAccount(stores), /Recovered Packaging posting rule/);
    assert.deepEqual(rows, before);
  }
});

test('a competing first-time provision retries the entire posting transaction', async () => {
  const {stores} = fixture();
  const conflict = Object.assign(new Error('duplicate key'), {code:'23505'});
  stores.Account.create = async () => { throw conflict; };
  await assert.rejects(recoveredPackagingAccount(stores), error => error.code === '40001' && error.cause === conflict);
});

test('the GM can repair an invalid recovery mapping only by selecting the dedicated child', async () => {
  const ordinary = {id:'raw', account_number:'1310', name:'Raw Materials & Packaging Inventory', account_type:'asset', normal_balance:'debit'};
  const invalidRule = {...rule, account_id:ordinary.id, is_active:false};
  const {stores, rows} = fixture({Account:[parent, recycled, ordinary], PostingRule:[invalidRule]});
  const gm = {user:{id:'gm', role:'admin'}};
  const edit = account_id => preparePostingRule(stores, gm, {account_id, is_active:true}, invalidRule);
  await assert.rejects(edit('raw'), /Recovered Packaging subaccount/);
  const repaired = await edit('recycled');
  assert.equal(repaired.account_id, recycled.id);
  assert.equal(repaired.account_number, recycled.account_number);
  assert.equal(repaired.is_active, true);
  rows.TreasuryAccount.push({id:'bank', gl_account_id:'recycled'});
  await assert.rejects(edit('recycled'), /Recovered Packaging subaccount/);
});
