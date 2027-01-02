import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { fixture, functionRoute, request, date, user } from './helpers/cashier.mjs';
import { cashierAction } from '../src/server/domain/cashier-workspace.js';
import { buildCashFlow } from '../src/lib/cash-flow.js';

const depositReceipt='private/test-deposit-receipt';
const capitalReceipt='private/test-contribution-receipt';
const transfer=()=>({action:'cashierSavings',kind:'transfer',accountId:'till',toAccountId:'bank',date,amount:25000,requestKey:crypto.randomUUID(),receiptFileUri:depositReceipt});
const capital=()=>({action:'cashierSavings',kind:'capital',toAccountId:'bank',date,amount:50000,requestKey:crypto.randomUUID(),receiptFileUri:capitalReceipt});

async function savingsFixture(db) {
  const f=await fixture(db);
  f.client.validateTreasuryReceipt=async uri=>{
    if(![depositReceipt,capitalReceipt].includes(uri))throw Error('Choose an uploaded savings receipt.');
    return uri;
  };
  const equity=await f.entities.Account.create({account_number:'3100',name:'Share capital',account_type:'equity',normal_balance:'credit',is_posting:true,is_active:true,balance:0});
  return {...f,equity,post:body=>cashierAction(f.client,user,body)};
}

test('a cashier deposits cash into a bank, then receives new capital directly into that bank',async()=>{
  const {entities:s,equity,post}=await savingsFixture();
  const saving=await post(transfer()),injection=await post(capital());
  assert.notEqual(saving.transaction.journal_id,injection.transaction.journal_id);
  assert.equal(saving.transaction.receipt_url,depositReceipt);
  assert.equal(saving.transaction.description,'Daily savings transfer');
  assert.equal(injection.transaction.description,'Share capital deposit');
  assert.equal(injection.transaction.receipt_url,capitalReceipt);
  assert.equal((await s.TreasuryAccount.get('bank')).balance,175000);
  assert.equal((await s.Account.get('bank-gl')).balance,175000);
  assert.equal((await s.TreasuryAccount.get('till')).balance,75000);
  assert.equal((await s.Account.get('till-gl')).balance,75000);
  assert.equal((await s.Account.get(equity.id)).balance,50000);

  const journals=await s.JournalEntry.list(),lines=await s.JournalLine.list();
  const journalLines=id=>lines.filter(l=>l.journal_id===id).map(l=>[l.account_id,l.debit,l.credit]).sort();
  assert.equal(journals.length,2);
  assert.ok(journals.every(j=>j.status==='posted'&&j.entry_date===date));
  assert.equal(journals.find(j=>j.id===saving.transaction.journal_id).savings_receipt_uri,depositReceipt);
  assert.equal(journals.find(j=>j.id===injection.transaction.journal_id).savings_receipt_uri,capitalReceipt);
  assert.deepEqual(journalLines(saving.transaction.journal_id),[['bank-gl',25000,0],['till-gl',0,25000]].sort());
  assert.deepEqual(journalLines(injection.transaction.journal_id),[['bank-gl',50000,0],[equity.id,0,50000]].sort());
  const tx=await s.TreasuryTransaction.list();
  const transferLines=tx.filter(t=>t.journal_id===saving.transaction.journal_id);
  assert.equal(transferLines.length,2);
  assert.ok(transferLines.every(t=>t.reference===saving.transaction.transaction_number&&t.source_document_number===t.reference));
  assert.equal(tx.filter(t=>t.journal_id===injection.transaction.journal_id).length,1);
  const report=buildCashFlow({accounts:await s.Account.list(),treasury:await s.TreasuryAccount.list(),journals,cashLines:lines,periodLines:lines,from:date,to:date});
  assert.equal(report.internal_transfers,25000);
  assert.equal(report.inflow,50000);
  assert.equal(report.outflow,0);
  assert.equal(report.activities.find(a=>a.key==='financing').net,50000);
  assert.equal(report.activities.find(a=>a.key==='operating').net,0);
  const desk=await post({action:'cashierWorkspace',date});
  assert.ok(desk.savingsAccounts.some(a=>a.id==='bank'));
  assert.ok(!desk.accounts.some(a=>a.id==='bank'));
  assert.equal(desk.savingsAccounts.find(a=>a.id==='bank').balance,undefined);
  assert.equal(desk.savingsMovements.length,2);
});

test('a cashier can transfer between two banks or withdraw to cash using the dedicated savings action',async()=>{
  const {entities:s,post}=await savingsFixture();
  const secondGL=await s.Account.create({name:'Second bank',account_number:'test-bank-2',account_type:'asset',normal_balance:'debit',is_active:true,is_posting:true,balance:0});
  const secondBank=await s.TreasuryAccount.create({name:'Second bank',account_type:'bank',gl_account_id:secondGL.id,is_active:true,balance:0});
  await post({...transfer(),accountId:'bank',toAccountId:secondBank.id});
  await post({...transfer(),accountId:secondBank.id,toAccountId:'till',receiptFileUri:capitalReceipt,amount:7000});
  assert.equal((await s.TreasuryAccount.get('bank')).balance,75000);
  assert.equal((await s.TreasuryAccount.get(secondBank.id)).balance,18000);
  assert.equal((await s.TreasuryAccount.get('till')).balance,107000);
  assert.equal((await s.Account.get(secondGL.id)).balance,18000);
});

test('a retry returns the original journal, and changed details or a reused proof cannot create a second deposit',async()=>{
  const {post,entities:s}=await savingsFixture(),body=transfer();
  const first=await post(body),again=await post(body);
  assert.equal(again.transaction.journal_id,first.transaction.journal_id);
  assert.equal(again.reused,true);
  await assert.rejects(post({...body,amount:24000}));
  await assert.rejects(post({...body,requestKey:crypto.randomUUID()}));
  await assert.rejects(post({...capital(),receiptFileUri:depositReceipt}));
  assert.equal((await s.JournalEntry.list()).length,1);
  assert.equal((await s.TreasuryTransaction.list()).length,2);
  assert.equal((await s.Account.get('bank-gl')).balance,125000);
});

test('invalid savings details and unauthorized staff leave the ledger untouched',async()=>{
  const {post,entities:s,rows,equity}=await savingsFixture();
  const noChange=async body=>{
    const before=structuredClone(rows);
    await assert.rejects(post(body));
    assert.deepEqual(rows,before);
  };
  for(const change of [{amount:0},{amount:100001},{toAccountId:'till'},{toAccountId:'missing'},{receiptFileUri:''},{receiptFileUri:'https://example.invalid/receipt'}]){
    await noChange({...transfer(),...change});
  }
  await s.TreasuryAccount.update('bank',{gl_account_id:'till-gl'});
  await noChange(transfer());
  await s.TreasuryAccount.update('bank',{gl_account_id:'bank-gl',is_active:false});
  await noChange(capital());
  await s.TreasuryAccount.update('bank',{is_active:true});
  await s.Account.update(equity.id,{is_posting:false});
  await noChange(capital());
  await s.Employee.update('cashier',{role:'driver'});
  await noChange(transfer());
  await s.Employee.update('cashier',{role:'cashier',status:'inactive'});
  await noChange(transfer());
});

test('the fieldOps transaction rolls back a failed deposit and permits a successful retry',async()=>{
  const db=new PGlite();
  try {
    const {client,entities:s}=await savingsFixture(db),route=await functionRoute();
    globalThis.__cashierClient=client;
    globalThis.__cashierTransaction=async invoke=>{
      await db.exec('BEGIN');
      try { const response=await invoke();await db.exec('COMMIT');return response; }
      catch(err){await db.exec('ROLLBACK');throw err;}
    };
    const state=async()=>(await db.query('SELECT * FROM fixture_entity ORDER BY entity,id')).rows;
    const body=transfer(),params={params:Promise.resolve({name:'fieldOps'})};
    await s.AccountingPeriod.update('period',{status:'closed'});
    const closed=await state();
    assert.ok((await route(request(body),params)).status>=400);
    assert.deepEqual(await state(),closed);
    await s.AccountingPeriod.update('period',{status:'open'});
    const before=await state();
    const update=s.TreasuryAccount.update;
    s.TreasuryAccount.update=async(id,patch)=>{
      if(id==='bank')throw Error('Deposit fixture unavailable');
      return update(id,patch);
    };
    assert.ok((await route(request(body),params)).status>=400);
    assert.deepEqual(await state(),before);
    s.TreasuryAccount.update=update;
    assert.equal((await route(request(body),params)).status,200);
    assert.equal((await route(request(body),params)).status,200);
    assert.equal((await s.JournalEntry.list()).length,1);
    assert.equal((await s.Account.get('bank-gl')).balance,125000);
    assert.equal((await s.TreasuryAccount.get('till')).balance,75000);
  }finally{
    delete globalThis.__cashierClient;
    delete globalThis.__cashierTransaction;
    await db.close();
  }
});
