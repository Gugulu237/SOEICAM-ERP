import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './helpers/cashier.mjs';
import {postJournal} from '../src/server/domain/field-ops.js';
import {recurringBillId,verifiedRecurringBill} from '../src/server/domain/recurring-bill-evidence.js';
import {recordPrepayment,recognizeApprovedPrepaidMonth,prepaidOccurrences} from '../src/server/domain/recurring-prepayments.js';
import {prepareRecurringExpense,recurringExpenseWorkspace,recordRecurringExpense,previewDueAccrual} from '../src/server/domain/recurring-expenses.js';

const context={user:{id:'gm',role:'admin',full_name:'General Manager'},employee:null,role:'admin'};
const today='2026-12-03';
const request=()=>({action:'prepay',requestKey:crypto.randomUUID(),accountId:'expense',supplierId:'supplier',payableAccountId:'payable',
  prepaidAccountId:'',treasuryAccountId:'till',paymentDate:'2026-01-02',reference:'INS-2026-01',startMonth:'2026-01',months:12,total:85000});

async function setup(openingDate='2025-12-31'){
  const f=await fixture(),stores=f.entities;
  for(const entity of ['Bill','AuditLog']){
    const create=stores[entity].create;
    stores[entity].create=async value=>{
      if(!value.id)return create(value);
      assert.ok(!await stores[entity].get(value.id));
      f.rows[entity].push(structuredClone(value));return structuredClone(value);
    };
  }
  await stores.AccountingPeriod.update('period',{start_date:'2025-01-01',end_date:'2027-12-31'});
  await stores.Account.update('expense',{name:'Vehicle insurance'});
  await stores.Account.update('till-gl',{balance:0});
  const equity=await stores.Account.create({name:'Opening equity',account_number:'OP',account_type:'equity',normal_balance:'credit',balance:0,is_active:true,is_posting:true});
  await postJournal({entities:stores},{entryDate:openingDate,description:'Opening cash',sourceModule:'opening_balances',sourceDocumentType:'Fixture',sourceDocumentId:'opening',
    userId:context.user.id,lines:[{account_id:'till-gl',debit:100000,credit:0},{account_id:equity.id,debit:0,credit:100000}]});
  await stores.TreasuryAccount.update('till',{balance:100000});
  return {stores,post:body=>recordPrepayment(stores,context,body,{today})};
}

test('prepayment rejects a posted supplier or treasury reference, an orphan monthly journal and insufficient historic cash',async()=>{
  for(const reason of ['supplier','treasury','existingBill','orphan','historical']){
    const {stores,post}=await setup(reason==='historical'?'2026-02-01':undefined),body=request();
    if(reason==='supplier')await stores.Payment.create({party_id:'supplier',status:'posted',amount:85000,reference:' ins-2026-01 '});
    if(reason==='treasury')await stores.TreasuryTransaction.create({treasury_account_id:'till',reference:'INS-2026-01'});
    if(reason==='existingBill')await stores.Bill.create({supplier_id:'supplier',status:'open',supplier_invoice_reference:' INS-2026-01 '});
    if(reason==='orphan')await stores.JournalEntry.create({source_module:'recurring_expenses',source_document_id:recurringBillId('expense','2026-10'),status:'posted'});
    await assert.rejects(post(body),reason==='historical'?/historical date/:reason==='orphan'?/already covers/:reason==='existingBill'?/bill reference already exists/:/already has a payment/);
    assert.equal((await stores.Bill.list()).length,reason==='existingBill'?1:0);
  }
});

test('scheduled service verifies authorization, prepaid asset, allocation, source journals and cash evidence',async()=>{
  const {stores,post}=await setup(),body=request(),funded=await post(body);
  assert.equal((await post(body)).reused,true);
  const [row]=prepaidOccurrences([funded.bill],today);
  const input={accountId:row.account_id,period:row.period,token:row.token};
  assert.equal(await verifiedRecurringBill(stores,{...funded.bill,recurring_prepaid_terms:{...funded.bill.recurring_prepaid_terms,prepaidAccountId:'till-gl'}}),false);
  const event=await stores.AuditLog.get(funded.bill.recurring_authorization_id);
  const allocation=(await stores.PaymentAllocation.list())[0],tx=await stores.TreasuryTransaction.get(funded.bill.recurring_prepaid_transaction_id);
  for(const [store,record,bad] of [
    [stores.AuditLog,event,{recurring_terms_hash:'forged'}],
    [stores.PaymentAllocation,allocation,{amount:84000}],
    [stores.TreasuryTransaction,tx,{treasury_account_id:'other'}],
  ]){
    await store.update(record.id,bad);
    await assert.rejects(recognizeApprovedPrepaidMonth(stores,input,{today}),/Reconcile the original prepaid/);
    await store.update(record.id,record);
  }
  const first=await recognizeApprovedPrepaidMonth(stores,input,{today});
  assert.equal(first.amount,7084);assert.equal(first.reused,false);
  const repeated=await recognizeApprovedPrepaidMonth(stores,input,{today});
  assert.equal(repeated.journal.id,first.journal.id);assert.equal(repeated.reused,true);
  assert.equal((await stores.TreasuryTransaction.list()).length,1);
  assert.equal((await stores.Payment.list()).length,1);
  assert.equal((await stores.Supplier.get('supplier')).balance,0);
  assert.equal((await stores.Account.get('expense')).balance,7084);
  const execution=(await stores.AuditLog.filter({action:'recognize_prepaid_service'}))[0];
  assert.equal(execution.recurring_service_execution,'scheduled');assert.equal(execution.user_id,'gm');
});

test('two insurance suppliers share an expense account without hiding or duplicating another supplier’s monthly charge',async()=>{
  const {stores,post}=await setup(),monthEnd='2026-01-31';
  const [second,third]=await stores.Supplier.bulkCreate([{name:'Insurer Two',is_active:true,balance:0},{name:'Insurer Three',is_active:true,balance:0}]);
  const schedule=await prepareRecurringExpense(stores,context,{enabled:true,amount:500,supplier_id:'supplier',payable_account_id:'payable',
    effective_month:'2026-01',due_day:1},await stores.Account.get('expense'),null,'2026-01-01');
  await stores.Account.update('expense',{recurring_expense:schedule});
  const upfront={...request(),total:12000,supplierId:second.id};
  const first=await post(upfront);
  const workspace=()=>recurringExpenseWorkspace(stores,context,{today:monthEnd});
  const ordinary=(await workspace()).rows.find(row=>row.period==='2026-01');
  assert.equal(ordinary.supplier_id,'supplier');assert.equal(ordinary.status,'pending');
  const selection={accountId:ordinary.account_id,period:ordinary.period,token:ordinary.token};
  const review=await previewDueAccrual(stores,context,{rows:[selection]},{today:monthEnd});
  assert.equal(review.total,500);
  await recordRecurringExpense(stores,context,{...selection,action:'accrue',requestKey:crypto.randomUUID()},{today:monthEnd});
  const other=await post({...upfront,supplierId:third.id,requestKey:crypto.randomUUID()});
  assert.notEqual(other.bill.id,first.bill.id);assert.notEqual(other.bill.bill_number,first.bill.bill_number);
  await assert.rejects(post({...upfront,startMonth:'2026-02',reference:'OVERLAP',requestKey:crypto.randomUUID()}),/already covers/);
  const view=await workspace(),policies=view.prepaid_rows.filter(row=>row.period==='2026-01');
  assert.equal(policies.length,2);assert.equal(view.rows.find(row=>row.period==='2026-01').status,'open');
  await assert.rejects(recognizeApprovedPrepaidMonth(stores,{accountId:'expense',period:'2026-01',token:policies[0].token},{today:monthEnd}),/specific prepaid bill/);
  const releases=[];
  for(const row of policies){
    const input={billId:row.bill_id,period:row.period,token:row.token};
    releases.push(await recognizeApprovedPrepaidMonth(stores,input,{today:monthEnd}));
    assert.equal((await recognizeApprovedPrepaidMonth(stores,input,{today:monthEnd})).reused,true);
  }
  assert.notEqual(releases[0].journal.id,releases[1].journal.id);
  assert.equal((await stores.Account.get('expense')).balance,2500);
  assert.equal((await stores.Account.get('payable')).balance,500);
  assert.equal((await stores.TreasuryAccount.get('till')).balance,76000);
});
