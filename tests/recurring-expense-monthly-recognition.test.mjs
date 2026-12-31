import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { build } from 'esbuild';
import { assetTestDatabase } from './helpers/asset-test-database.mjs';
import { monthEnd, shiftMonth } from '../src/lib/asset-schedule.js';

// Run the HTTP handlers and production entity stores on the real ERP schema.
// The test supplies only an authenticated GM and a transaction-bound database.
const built = await build({
  stdin: { resolveDir: process.cwd(), contents: [
    "export {GET,POST} from './src/app/api/accounting/recurring-expenses/route.js';",
    "export {serviceEntities} from './src/server/entities.js';",
    "export {computeActivity,netProfit} from './src/lib/statements.js';",
    "export {postJournal} from './src/server/domain/field-ops.js';",
    "export {runAutomaticExpenseAccruals} from './src/server/domain/recurring-expenses.js';",
    "export {runDuePrepayments} from './src/server/domain/recurring-prepayment-run.js';",
  ].join('\n') },
  bundle: true, format: 'esm', platform: 'node', write: false, tsconfig: 'jsconfig.json',
  plugins: [{ name: 'recurring-monthly-database', setup(builder) {
    const modules = {
      auth: "export const checkOrigin=()=>{},authenticateRequest=async()=>({role:'admin',user:{id:'finance-test',role:'admin',full_name:'General Manager'}}),apiError=e=>Response.json({error:e.message},{status:e.status||400});",
      db: "export const database=()=>globalThis.__assetDB,transaction=fn=>globalThis.__assetTransaction(fn);",
      empty: '',
    };
    builder.onResolve({filter:/^server-only$/},()=>({path:'empty',namespace:'fixture'}));
    builder.onResolve({filter:/^@\/server\/auth$/},()=>({path:'auth',namespace:'fixture'}));
    builder.onResolve({filter:/(?:^|\/)db(?:\.js)?$/},()=>({path:'db',namespace:'fixture'}));
    builder.onResolve({filter:/^@\/lib\/posting$/},()=>({path:path.resolve('src/server/domain/field-ops.js')}));
    builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:modules[args.path]}));
  }}],
});
const {GET,POST,serviceEntities:s,computeActivity,netProfit,postJournal,runDuePrepayments,runAutomaticExpenseAccruals} =
  await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text+'\n//# sourceURL=recurring-http-fixture.mjs').toString('base64'));

const endpoint = 'http://localhost/api/accounting/recurring-expenses';
const noon = date => new Date(date+'T12:00:00Z').getTime();
async function action(body, success=true) {
  const response = await POST(new Request(endpoint, {method:'POST',body:JSON.stringify(body)}));
  const result = await response.json();
  assert.equal(response.ok, success, body.action+' returned '+response.status+' '+JSON.stringify(result));
  return result;
}
async function workspace() {
  const response = await GET(new Request(endpoint));
  const result = await response.json();
  assert.equal(response.ok, true, JSON.stringify(result));
  return result;
}
async function seed(t, today) {
  const fixture = await assetTestDatabase();
  t.after(fixture.close);
  t.mock.timers.enable({apis:['Date'],now:noon(today)});
  await s.CompanySettings.create({company_name:'Fixture',next_journal_number:1});
  for (const year of [2025,2026,2027]) {
    await s.AccountingPeriod.create({name:String(year),fiscal_year:String(year),period_number:1,
      start_date:year+'-01-01',end_date:year+'-12-31',status:'open'});
  }
  for (const [id,type,normal] of [
    ['rent','expense','debit'],['insurance','expense','debit'],['cash','asset','debit'],
    ['supplier-ap','liability','credit'],['equity','equity','credit'],
  ]) {
    await s.Account.create({id,name:id,account_number:id,account_type:type,normal_balance:normal,
      currency:'XAF',is_active:true,is_posting:true,balance:0});
  }
  await s.Supplier.create({id:'company',name:'Fixture supplier',is_active:true,balance:0});
  await s.TreasuryAccount.create({id:'bank',name:'Fixture bank',account_type:'bank',
    is_active:true,gl_account_id:'cash',balance:500000});
  await fixture.transaction(()=>postJournal({entities:s},{entryDate:'2025-01-01',
    description:'Fixture opening bank',sourceModule:'opening_balances',sourceDocumentType:'Fixture',
    sourceDocumentId:'opening',userId:'finance-test',lines:[
      {account_id:'cash',debit:500000,credit:0},{account_id:'equity',debit:0,credit:500000},
    ]}));
  return fixture;
}
async function statements() {
  const [accounts,journals,lines] = await Promise.all([s.Account.list(),s.JournalEntry.list(),s.JournalLine.list()]);
  const journalsById = Object.fromEntries(journals.map(journal=>[journal.id,journal]));
  return (fromDate,toDate)=>{
    const activity=computeActivity({journalsById,lines,fromDate,toDate});
    return {activity,profit:netProfit(accounts,activity)};
  };
}
const selection = row => ({accountId:row.account_id,period:row.period,token:row.token});

test('rent entered in December accrues to its service months and settlement affects December cash once', async t => {
  await seed(t,'2026-12-03');
  await action({action:'configure',requestKey:crypto.randomUUID(),accountId:'rent',expectedRevision:0,
    settings:{enabled:true,amount:130000,supplier_id:'company',payable_account_id:'supplier-ap',
      effective_month:'2026-10',effective_date:'2026-10-15',due_day:28}});
  const unpaid = (await workspace()).rows.filter(r=>r.period<'2026-12');
  assert.deepEqual(unpaid.map(r=>r.bill_date),['2026-10-15','2026-11-01']);
  const rows = unpaid.map(selection);
  const preview = await action({action:'previewDueAccrual',rows});
  const accrue = {action:'accrueDue',rows,confirmed:true,reviewToken:preview.token,requestKey:crypto.randomUUID()};
  await action(accrue);
  await action(accrue);
  const october = (await workspace()).rows.find(r=>r.period==='2026-10');
  const pay = {action:'pay',...selection(october),requestKey:crypto.randomUUID(),treasuryAccountId:'bank',
    date:'2026-12-03',amount:130000,reference:'Rent October'};
  await action(pay);
  await action(pay);
  const period = await statements();
  assert.equal(period('2026-10-01','2026-10-14').profit,0);
  assert.equal(period('2026-10-15','2026-10-31').profit,-130000);
  assert.equal(period('2026-11-01','2026-11-30').profit,-130000);
  const dec = period('2026-12-01','2026-12-31');
  assert.equal(dec.profit,0);
  assert.equal(dec.activity.cash.period,-130000);
  assert.equal(dec.activity['supplier-ap'].closing,-130000);
  assert.equal((await s.Payment.list()).length,1);
  assert.equal((await s.TreasuryTransaction.list()).length,1);
  assert.deepEqual((await s.Bill.list()).map(b=>Number(b.balance)).sort((a,b)=>a-b),[0,130000]);
});

test('matches a December cash journal to October and November rent and the actual December fee once',async t=>{
  const fixture=await seed(t,'2026-12-04');
  await action({action:'configure',requestKey:crypto.randomUUID(),accountId:'rent',expectedRevision:0,
    settings:{enabled:true,amount:130000,supplier_id:'company',payable_account_id:'supplier-ap',
      effective_month:'2026-10',effective_date:'2026-10-01',due_day:28}});
  const rows=(await workspace()).rows.filter(r=>r.period<'2026-12').map(selection);
  const proposal=await action({action:'previewDueAccrual',rows});
  await action({action:'accrueDue',rows,confirmed:true,reviewToken:proposal.token,requestKey:crypto.randomUUID()});
  const source=await fixture.transaction(async()=>{
    const {journal}=await postJournal({entities:s},{entryDate:'2026-12-04',description:'Rent paid in arrears',
      sourceModule:'manual',sourceDocumentType:'manual_journal',sourceDocumentId:'MAN-rent-test',userId:'finance-test',
      lines:[{account_id:'rent',debit:263000,credit:0},{account_id:'cash',debit:0,credit:263000}]});
    await s.TreasuryAccount.update('bank',{balance:237000});
    return journal;
  });
  const bills=await s.Bill.list(),request={journalNumber:source.journal_number,billIds:bills.map(b=>b.id),feeAmount:3000,feeAccountId:'insurance'};
  const preview=()=>action({...request,action:'previewRentMatch'});
  const previewError=change=>action({...request,...change,action:'previewRentMatch'},false);
  assert.match((await previewError({billIds:[bills[0].id]})).error,/equal/);
  assert.match((await previewError({feeAccountId:'rent'})).error,/fee/);
  assert.match((await previewError({billIds:[bills[0].id,bills[0].id]})).error,/Select/);
  const first=await preview();
  assert.deepEqual(first.serviceMonths,['2026-10','2026-11']);
  assert.deepEqual([first.amount,first.feeAmount,first.total],[260000,3000,263000]);
  assert.equal((await s.Payment.list()).length,0);
  const pending=await s.Payment.create({bill_id:bills[0].id,payment_type:'supplier_payment',party_type:'supplier',party_id:'company',payment_date:'2026-12-04',status:'approved',amount:130000});
  assert.match((await previewError({})).error,/payments or allocations/);
  await s.Payment.update(pending.id,{status:'cancelled'});
  const commit={...request,action:'matchRentPayment',reviewToken:first.reviewToken};
  assert.match((await action(commit,false)).error,/changed/);
  const second=await preview();
  commit.reviewToken=second.reviewToken;
  const saved=await action(commit);
  assert.equal((await action(commit)).reused,true);
  assert.match((await action({...commit,feeAmount:2000},false)).error,/already/);
  const period=await statements();
  assert.equal(period('2026-10-01','2026-10-31').profit,-130000);
  assert.equal(period('2026-11-01','2026-11-30').profit,-130000);
  const dec=period('2026-12-01','2026-12-31');
  assert.equal(dec.profit,-3000);
  assert.equal(dec.activity.rent.period,0);
  assert.equal(dec.activity.cash.period,-263000);
  assert.equal(dec.activity['supplier-ap'].closing,0);
  assert.equal((await s.Supplier.get('company')).balance,0);
  assert.equal((await s.TreasuryAccount.get('bank')).balance,237000);
  assert.equal((await s.TreasuryTransaction.list()).length,0);
  assert.equal((await s.PaymentAllocation.list()).length,2);
  assert.deepEqual((await s.Bill.list()).map(b=>[b.status,b.amount_paid,b.balance]),[['paid',130000,0],['paid',130000,0]]);
  const payment=await s.Payment.get(saved.paymentId);
  assert.deepEqual([payment.amount,payment.payment_date,payment.rent_payment_source_journal_id],[260000,'2026-12-04',source.id]);
  assert.equal((await s.JournalEntry.get(source.id)).rent_matched_journal_id,saved.adjustmentJournalId);
});

test('rent match uses only the verified remaining debt and rejects reversed or closed-period cash journals',async t=>{
  const fixture=await seed(t,'2026-12-05');
  await action({action:'configure',requestKey:crypto.randomUUID(),accountId:'rent',expectedRevision:0,
    settings:{enabled:true,amount:130000,supplier_id:'company',payable_account_id:'supplier-ap',
      effective_month:'2026-11',effective_date:'2026-11-01',due_day:28}});
  const rows=(await workspace()).rows.filter(r=>r.period==='2026-11').map(selection);
  const due=await action({action:'previewDueAccrual',rows});
  await action({action:'accrueDue',rows,confirmed:true,reviewToken:due.token,requestKey:crypto.randomUUID()});
  const row=(await workspace()).rows.find(r=>r.period==='2026-11');
  await action({action:'pay',...selection(row),requestKey:crypto.randomUUID(),treasuryAccountId:'bank',
    date:'2026-12-01',amount:10000,reference:'First instalment'});
  const {journal}=await fixture.transaction(()=>postJournal({entities:s},{entryDate:'2026-12-04',description:'Balance of rent',
    sourceModule:'manual',sourceDocumentType:'manual_journal',sourceDocumentId:'MAN-rent-partial',userId:'finance-test',
    lines:[{account_id:'rent',debit:120000,credit:0},{account_id:'cash',debit:0,credit:120000}]}));
  const request={action:'previewRentMatch',journalNumber:journal.journal_number,billIds:[row.bill_id],feeAmount:0};
  await s.JournalEntry.update(journal.id,{reversed_by_journal:'existing-reversal'});
  assert.match((await action(request,false)).error,/reversed/);
  await s.JournalEntry.update(journal.id,{reversed_by_journal:''});
  const annual=(await s.AccountingPeriod.list()).find(p=>p.fiscal_year==='2026');
  await s.AccountingPeriod.update(annual.id,{status:'closed'});
  assert.match((await action(request,false)).error,/open accounting period/);
  await s.AccountingPeriod.update(annual.id,{status:'open'});
  const preview=await action(request);
  assert.equal(preview.amount,120000);
  await action({...request,action:'matchRentPayment',reviewToken:preview.reviewToken});
  assert.deepEqual((await s.PaymentAllocation.list()).map(a=>a.amount).sort((a,b)=>a-b),[10000,120000]);
  assert.equal((await s.Supplier.get('company')).balance,0);
  const period=await statements();
  assert.equal(period('2026-11-01','2026-11-30').profit,-130000);
  assert.equal(period('2026-12-01','2026-12-31').profit,0);
  assert.equal(period('2026-12-01','2026-12-31').activity.cash.period,-130000);
});

test('automatic rent accrues 130,000 per service month, pays landlord arrears once and resumes after downtime',async t=>{
  const fixture=await seed(t,'2026-11-04');
  const setup={enabled:true,auto_accrue:true,amount:130000,supplier_id:'company',payable_account_id:'supplier-ap',
    effective_month:'2026-11',effective_date:'2026-11-07',due_day:28};
  await action({action:'configure',requestKey:crypto.randomUUID(),accountId:'rent',expectedRevision:0,settings:setup});
  await action({action:'configure',requestKey:crypto.randomUUID(),accountId:'insurance',expectedRevision:0,settings:{...setup,auto_accrue:false}});
  const tick=()=>runAutomaticExpenseAccruals(s,fixture.transaction);
  assert.equal((await tick()).posted,0);
  t.mock.timers.setTime(noon('2026-12-15'));
  const december=await tick();
  assert.deepEqual(december.issues,[]);
  assert.equal(december.posted,2);
  assert.equal((await tick()).posted,0);
  assert.equal((await s.Supplier.get('company')).balance,260000);
  assert.equal((await s.TreasuryTransaction.list()).length,0);
  assert.equal((await s.AuditLog.filter({action:'auto_accrue_recurring_expense'})).length,2);
  const rentBills=(await workspace()).rows.filter(r=>r.account_id==='rent');
  assert.deepEqual(rentBills.map(row=>row.bill_date),['2026-11-07','2026-12-01']);
  assert.deepEqual(rentBills.map(row=>row.due_date),['2026-11-28','2026-12-28']);
  const novemberBill=rentBills.find(row=>row.period==='2026-11');
  await action({action:'pay',...selection(novemberBill),requestKey:crypto.randomUUID(),treasuryAccountId:'bank',date:'2026-12-15',amount:130000,reference:'November rent settled'});
  const check=await statements();
  assert.equal(check('2026-11-01','2026-11-30').profit,-130000);
  assert.equal(check('2026-12-01','2026-12-31').profit,-130000);
  assert.equal(check('2026-12-01','2026-12-31').activity.cash.period,-130000);
  assert.equal((await s.Supplier.get('company')).balance,130000);
  await action({action:'configure',requestKey:crypto.randomUUID(),accountId:'rent',expectedRevision:1,settings:{...setup,enabled:false,effective_month:'2027-01',effective_date:'2027-01-01'}});
  t.mock.timers.setTime(noon('2027-01-05'));
  assert.equal((await tick()).posted,0);
  assert.equal((await s.Bill.list()).length,2);
});

test('automatic rent skips prepaid months and retries locked periods in their original month',async t=>{
  const fixture=await seed(t,'2026-10-05');
  await action({action:'prepay',requestKey:crypto.randomUUID(),accountId:'rent',supplierId:'company',
    payableAccountId:'supplier-ap',treasuryAccountId:'bank',paymentDate:'2026-10-05',reference:'October prepayment',startMonth:'2026-10',months:1,total:130000});
  await action({action:'configure',requestKey:crypto.randomUUID(),accountId:'rent',expectedRevision:0,settings:{
    enabled:true,amount:130000,auto_accrue:true,supplier_id:'company',payable_account_id:'supplier-ap',effective_month:'2026-10',due_day:1}});
  const lock=await s.AccountingPeriod.create({name:'November',fiscal_year:'2026',period_number:11,start_date:'2026-11-01',end_date:'2026-11-30',status:'locked'});
  t.mock.timers.setTime(noon('2026-12-05'));
  const tick=()=>runAutomaticExpenseAccruals(s,fixture.transaction);
  const first=await tick();assert.equal(first.posted,1);assert.deepEqual(first.issues.map(i=>i.period),['2026-11']);
  assert.equal((await s.Supplier.get('company')).balance,130000);
  await s.AccountingPeriod.update(lock.id,{status:'open'});
  assert.equal((await tick()).posted,1);
  assert.equal((await tick()).posted,0);
  assert.deepEqual((await s.Bill.list()).filter(b=>!b.recurring_prepaid).map(b=>b.bill_date).sort(),['2026-11-01','2026-12-01']);
});

test('an annual prepaid premium pays once, expenses each coverage month and exhausts its asset exactly', async t => {
  const fixture=await seed(t,'2025-12-15');
  const payment = {action:'prepay',requestKey:crypto.randomUUID(),accountId:'insurance',
    supplierId:'company',payableAccountId:'supplier-ap',treasuryAccountId:'bank',paymentDate:'2025-12-15',
    reference:'Annual policy 2026',startMonth:'2026-01',months:12,total:85000};
  await action(payment);
  await action(payment);
  const prepaid = (await s.Account.list()).find(account=>account.name==='Prepaid Expenses');
  assert.ok(prepaid,'the advance is carried by a prepaid asset');
  const paid = (await statements())('2025-12-01','2025-12-31');
  assert.equal(paid.profit,0);
  assert.equal(paid.activity.cash.period,-85000);
  assert.equal(paid.activity[prepaid.id].closing,85000);
  assert.equal(paid.activity['supplier-ap'].closing,0);
  let last;
  for(let index=0;index<12;index++) {
    const month = shiftMonth('2026-01',index);
    t.mock.timers.setTime(noon(month+'-15'));
    assert.equal((await runDuePrepayments(s,fixture.transaction)).posted,0);
    t.mock.timers.setTime(noon(monthEnd(month)));
    const row = (await workspace()).prepaid_rows.find(r=>r.period===month && r.account_id==='insurance');
    assert.ok(row,'scheduled release for '+month);
    last = {action:'recognizePrepaid',...selection(row),requestKey:crypto.randomUUID()};
    if(index%2===0) {
      const result=await runDuePrepayments(s,fixture.transaction);
      assert.deepEqual(result.issues,[]);
      assert.equal(result.posted,1);
    } else await action(last);
    await action(last);
    assert.equal((await runDuePrepayments(s,fixture.transaction)).posted,0);
  }
  t.mock.timers.setTime(noon('2027-01-31'));
  assert.ok(!(await workspace()).prepaid_rows.some(r=>r.period==='2027-01'));
  await action({...last,period:'2027-01',requestKey:crypto.randomUUID()},false);
  const period=await statements();
  let remaining=85000;
  for(let index=0;index<12;index++) {
    const month=shiftMonth('2026-01',index),charge=index<4?7084:7083;
    remaining-=charge;
    const release=period(month+'-01',monthEnd(month));
    assert.equal(release.profit,-charge,month);
    assert.equal(release.activity.insurance.period,charge);
    assert.equal(release.activity[prepaid.id].closing,remaining);
    assert.equal(release.activity.cash.period,0);
  }
  assert.equal(remaining,0);
  assert.equal(period('2027-01-01','2027-01-31').profit,0);
  assert.equal(period('2026-01-01','2026-12-31').profit,-85000);
  assert.equal((await s.Payment.list()).length,1);
  assert.equal((await s.TreasuryTransaction.list()).length,1);
  assert.equal((await s.Bill.list()).length,1);
});

test('a locked historical month stays pending while later open service months post once', async t => {
  const fixture=await seed(t,'2025-12-15');
  await action({action:'prepay',requestKey:crypto.randomUUID(),accountId:'insurance',
    supplierId:'company',payableAccountId:'supplier-ap',treasuryAccountId:'bank',paymentDate:'2025-12-15',
    reference:'Three month policy',startMonth:'2026-01',months:3,total:9000});
  const closed=await s.AccountingPeriod.create({name:'Closed January',fiscal_year:'2026',period_number:1,
    start_date:'2026-01-01',end_date:'2026-01-31',status:'locked'});
  t.mock.timers.setTime(noon('2026-03-31'));
  const first=await runDuePrepayments(s,fixture.transaction);
  assert.equal(first.posted,2);
  assert.deepEqual(first.issues.map(issue=>issue.period),['2026-01']);
  const prior=await statements();
  assert.equal(prior('2026-01-01','2026-01-31').profit,0);
  assert.equal(prior('2026-02-01','2026-03-31').profit,-6000);
  await s.AccountingPeriod.update(closed.id,{status:'open'});
  assert.equal((await runDuePrepayments(s,fixture.transaction)).posted,1);
  assert.equal((await runDuePrepayments(s,fixture.transaction)).posted,0);
  assert.equal((await statements())('2026-01-01','2026-03-31').profit,-9000);
});
