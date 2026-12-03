import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {assetTestDatabase} from './helpers/asset-test-database.mjs';
import {businessDate} from '../src/lib/business-date.js';

const built=await build({
  stdin:{resolveDir:process.cwd(),contents:[
    "export {POST} from './src/app/api/accounting/payroll/route.js';",
    "export {serviceEntities} from './src/server/entities.js';",
    "export {postJournal} from './src/server/domain/field-ops.js';",
    "export {verifiedPayrollAdvance} from './src/server/domain/payroll-advances.js';",
  ].join('\n')},
  tsconfig:'jsconfig.json',bundle:true,format:'esm',platform:'node',write:false,
  plugins:[{name:'payroll-advance-database',setup(builder){
    builder.onResolve({filter:/^server-only$/},()=>({path:'empty',namespace:'fixture'}));
    builder.onResolve({filter:/^@\/server\/auth$/},()=>({path:'auth',namespace:'fixture'}));
    builder.onResolve({filter:/(?:^|\/)db(?:\.js)?$/},()=>({path:'db',namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:{
      auth:"export const checkOrigin=()=>{},authenticateRequest=async()=>globalThis.__advanceActor,apiError=e=>Response.json({error:e.message},{status:e.status||400});",
      db:"export const database=()=>globalThis.__assetDB,transaction=fn=>globalThis.__assetTransaction(fn);",
      empty:'',
    }[path]}));
  }}],
});
const {POST,serviceEntities:s,postJournal,verifiedPayrollAdvance}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const gm={user:{id:'gm',role:'admin',full_name:'Manager'},role:'admin'};
const date=businessDate();
const key=()=>crypto.randomUUID();

async function setup(t){
  const database=await assetTestDatabase();
  t.after(async()=>{delete globalThis.__advanceActor;await database.close();});
  await s.CompanySettings.create({company_name:'Payroll fixture',next_journal_number:1});
  await s.AccountingPeriod.create({id:'period',name:'Current year',fiscal_year:date.slice(0,4),period_number:1,start_date:date.slice(0,4)+'-01-01',end_date:date.slice(0,4)+'-12-31',status:'open'});
  const cashierEmployee=await s.Employee.create({id:'cashier',full_name:'Cashier',job_title:'Cashier',user_id:'cashier-login',role:'cashier',status:'active',allowed_modules:['payroll','cashier']});
  const cashier={user:{id:'cashier-login',role:'user',full_name:'Cashier'},role:'cashier',employee:cashierEmployee};
  for(const id of ['worker-a','worker-b']){
    await s.Employee.create({id,full_name:id,job_title:'Production assistant',user_id:id+'-login',role:'employee',status:'active',base_salary:125000});
  }
  for(const [id,name,type,normal] of [['till-gl','Cash till','asset','debit'],['capital','Opening equity','equity','credit']]){
    await s.Account.create({id,account_number:id,name,account_type:type,normal_balance:normal,currency:'XAF',is_active:true,is_posting:true,balance:0});
  }
  await s.TreasuryAccount.create({id:'till',name:'Advance till',is_active:true,account_type:'cash',gl_account_id:'till-gl',balance:100000,currency:'XAF'});
  await database.transaction(()=>postJournal({entities:s},{entryDate:date,description:'Opening till',sourceModule:'opening_balances',
    sourceDocumentType:'Fixture',sourceDocumentId:'fund-till',userId:gm.user.id,lines:[
      {account_id:'till-gl',debit:100000,credit:0},{account_id:'capital',debit:0,credit:100000},
    ]}));
  return {database,cashier};
}

async function request(body,actor=gm){
  globalThis.__advanceActor=actor;
  const response=await POST(new Request('http://localhost/api/accounting/payroll',{method:'POST',body:JSON.stringify(body)}));
  return {status:response.status,ok:response.ok,result:await response.json()};
}
async function accepted(body,actor){
  const response=await request(body,actor);
  assert.ok(response.ok,JSON.stringify(response.result));
  return response.result;
}
async function denied(body,actor){
  const response=await request(body,actor);
  assert.equal(response.ok,false,'unexpectedly accepted '+JSON.stringify(body));
  return response;
}
function authorize(employeeId,kind,amount,reference){
  return {action:'authorizeAdvance',requestKey:key(),employeeId,kind,amount,reference};
}
function disburse(advanceId,reference){
  return {action:'disburseAdvance',requestKey:key(),advanceId,reference,accountId:'till',date};
}
async function books(){
  const tables=['Account','Payment','TreasuryAccount','TreasuryTransaction','JournalEntry','JournalLine','AuditLog','CompanySettings'];
  return Object.fromEntries(await Promise.all(tables.map(async name=>[name,(await s[name].list()).sort((a,b)=>a.id.localeCompare(b.id))])));
}

test('GM authorization reserves no cash, cashier disbursement debits each employee receivable once and preserves independent balances',async t=>{
  const {cashier}=await setup(t),opening=await books();
  const approvals=[
    authorize('worker-a','salary_advance',21000,'Advance authorization A'),
    authorize('worker-b','employee_overdraft',15000,'Overdraft authorization B'),
  ];
  const approved=[];
  for(const body of approvals){
    const {payment}=await accepted(body);
    assert.equal(payment.party_id,body.employeeId);
    assert.equal(payment.payroll_advance_kind,body.kind);
    assert.equal(payment.status,'approved');
    approved.push(payment);
  }
  assert.equal((await s.JournalEntry.list()).length,opening.JournalEntry.length);
  assert.equal((await s.TreasuryTransaction.list()).length,0);
  assert.equal((await s.Account.get('till-gl')).balance,100000);
  assert.equal((await s.TreasuryAccount.get('till')).balance,100000);
  assert.equal((await accepted(approvals[0])).reused,true);
  await denied({...approvals[0],requestKey:key()});
  await denied({...approvals[0],amount:1000});
  assert.equal((await s.Payment.list()).length,2);

  const firstBody=disburse(approved[0].id,'Treasury receipt 001');
  const first=await accepted(firstBody,cashier);
  assert.equal(first.payment.status,'posted');
  assert.equal(first.payment.id,approved[0].id);
  const afterFirst=await books();
  assert.equal((await accepted(firstBody,cashier)).reused,true);
  await denied({...firstBody,reference:'Changed receipt'},cashier);
  await denied(disburse(approved[1].id,firstBody.reference),cashier);
  assert.deepEqual(await books(),afterFirst);
  const second=await accepted(disburse(approved[1].id,'Treasury receipt 002'),cashier);

  for(const [index,payment] of [first.payment,second.payment].entries()){
    const approval=approvals[index];
    const [header]=await s.JournalEntry.filter({source_module:'payroll',source_document_type:'PayrollAdvance',source_document_id:payment.id});
    assert.ok(header);
    assert.equal(header.status,'posted');
    assert.equal(header.entry_date,date);
    assert.equal(header.total_debit,approval.amount);
    assert.equal(header.total_credit,approval.amount);
    const lines=await s.JournalLine.filter({journal_id:header.id});
    assert.equal(lines.length,2);
    const asset=await s.Account.get(payment.employee_advance_account_id);
    assert.equal(asset.account_type,'asset');
    const debit=lines.find(row=>row.account_id===asset.id&&row.debit===approval.amount);
    assert.deepEqual([debit?.party_type,debit?.party_id],['employee',approval.employeeId]);
    assert.ok(lines.some(row=>row.account_id==='till-gl'&&row.credit===approval.amount));
    const movements=await s.TreasuryTransaction.filter({source:'payroll',source_document_id:payment.id});
    assert.equal(movements.length,1);
    assert.equal(movements[0].treasury_account_id,'till');
    assert.equal(movements[0].journal_id,header.id);
    assert.equal(movements[0].amount,approval.amount);
    assert.equal(payment.journal_id,header.id);
    assert.equal(payment.treasury_transaction_id,movements[0].id);
    assert.equal(await verifiedPayrollAdvance(s,payment),true);
    assert.equal(await verifiedPayrollAdvance(s,{...payment,party_id:'another-worker'}),false);
    const original=movements[0].amount;
    await s.TreasuryTransaction.update(movements[0].id,{amount:original+1});
    assert.equal(await verifiedPayrollAdvance(s,payment),false);
    await s.TreasuryTransaction.update(movements[0].id,{amount:original});
  }
  assert.equal((await s.Account.get('till-gl')).balance,64000);
  assert.equal((await s.TreasuryAccount.get('till')).balance,64000);
  assert.equal((await s.Account.get(first.payment.employee_advance_account_id)).balance,36000);
  assert.equal((await s.AuditLog.filter({action:'authorize_payroll_advance'})).length,2);
  assert.equal((await s.AuditLog.filter({action:'disburse_payroll_advance'})).length,2);
});

test('only authorized roles and current staff may issue an advance, and unavailable funds, invalid dates or locked periods cannot move cash',async t=>{
  const {cashier}=await setup(t),body=authorize('worker-a','salary_advance',25000,'Salary advance request');
  const before=await books();
  assert.equal((await denied(body,cashier)).status,403);
  await denied({...body,kind:'salary_payment'});
  await denied({...body,amount:0});
  await denied({...body,employeeId:'unregistered'});
  assert.deepEqual(await books(),before);

  const {payment}=await accepted(body);
  const outgoing=disburse(payment.id,'Payroll receipt valid');
  const approved=await books();
  assert.equal((await denied(outgoing,gm)).status,403);
  await denied({...outgoing,date:'9999-01-01'},cashier);
  await denied({...outgoing,advanceId:'not-an-authorization'},cashier);
  await s.Employee.update('worker-a',{status:'inactive'});
  await denied(outgoing,cashier);
  await s.Employee.update('worker-a',{status:'active'});
  await s.AccountingPeriod.update('period',{status:'closed'});
  await denied(outgoing,cashier);
  await s.AccountingPeriod.update('period',{status:'open'});
  assert.deepEqual(await books(),approved);

  const oversize=await accepted(authorize('worker-b','employee_overdraft',100001,'Large authorized amount'));
  const beforeFunds=await books();
  await denied(disburse(oversize.payment.id,'Not enough funds'),cashier);
  assert.deepEqual(await books(),beforeFunds);
  await accepted(outgoing,cashier);
  assert.equal((await s.TreasuryAccount.get('till')).balance,75000);
});

test('a failure when writing the treasury movement rolls back the journal, chart changes and advance status, and the same disbursement may be retried',async t=>{
  const {database,cashier}=await setup(t);
  const {payment}=await accepted(authorize('worker-b','employee_overdraft',10000,'Requested overdraft'));
  const body=disburse(payment.id,'Overdraft receipt');
  await database.db.exec("CREATE FUNCTION fail_advance_cash() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture cash movement rejected'; END; $$; CREATE TRIGGER fail_advance_cash BEFORE INSERT ON public.treasury_transaction FOR EACH ROW EXECUTE FUNCTION fail_advance_cash();");
  const before=await books();
  const failure=await denied(body,cashier);
  assert.match(failure.result.error,/fixture cash movement rejected/);
  assert.deepEqual(await books(),before);
  await database.db.exec("DROP TRIGGER fail_advance_cash ON public.treasury_transaction;");
  assert.equal((await accepted(body,cashier)).payment.status,'posted');
  assert.equal((await s.Payment.list()).length,1);
  assert.equal((await s.TreasuryTransaction.list()).length,1);
});
