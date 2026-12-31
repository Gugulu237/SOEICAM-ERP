import {canUseTreasury,assertTreasuryAccess,visibleTreasuryDocuments} from '../../lib/treasury-access.js';
import {payrollEmployeeData,employeePayrollChanged,payrollHierarchy} from './payroll-employees.js';
import { createHash } from 'node:crypto';
import { requireActiveContext, forbidden } from '../access.js';
import { assertModule } from './role-catalogue.js';
import { readRecords } from './commercial-workspace.js';
import { round2, postJournal, today } from './field-ops.js';
import { PAYSLIP_MONEY_FIELDS, payslipAmounts, payrollMoney, payrollPaymentDateFloor, payrollReviewMonth, payrollRunMonth } from '../../lib/payroll-values.js';
import {authorizePayrollAdvance,disbursePayrollAdvance} from './payroll-advances.js';
import {allocateAdvances,advanceBalance,eligibleAdvances,payrollAdvances,recordAdvanceOffsets} from './payroll-advance-recovery.js';
import {accruedSalariesPlan,accruedSalariesAccount,isEmployeeAdvanceAccount} from './payroll-ledger-accounts.js';
import {priorSalaryPostings,verifySalaryMatches} from './payroll-prior-postings.js';

const hash=value=>createHash('sha256').update(JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex');
const label=context=>context.employee?.full_name || context.user.full_name || context.user.email || context.user.id;
const openStatuses=['draft','calculated','under_review'];
function access(context,write=false) {
  const role=requireActiveContext(context);
  if(!['admin','cashier'].includes(role) || write && role!=='admin')throw forbidden(write?'Payroll adjustment and approval require the General Manager.':'Payroll is restricted to the General Manager and Cashier.');
  assertModule({...context,role},'payroll');return role;
}
const text=(v,name,max=1000)=>{if(typeof v!=='string' || v.trim().length<3 || v.trim().length>max)throw Error('Enter '+name+'.');return v.trim();};
const active=a=>a && a.is_active!==false && a.is_posting!==false;
const conflict=message=>Object.assign(Error(message),{status:409});
function revision(run,body) {if(!Number.isInteger(body.revision) || body.revision!==Number(run.payroll_revision || 0))throw conflict('Payroll changed in another window. Reload the payslips before continuing.');}
async function period(stores,date) {
  const periods=await readRecords(stores.AccountingPeriod,{start_date:{$lte:date},end_date:{$gte:date}});
  if(!periods.length || periods.some(p=>p.status!=='open'))throw Error('An open accounting period is required for this payroll date.');
}
const total=lines=>({employee_count:lines.length,total_gross:round2(lines.reduce((n,l)=>n+Number(l.gross_pay || 0),0)),total_deductions:round2(lines.reduce((n,l)=>n+Number(l.statutory_deductions || 0)+Number(l.other_deductions || 0)+Number(l.loan_repayment || 0)+Number(l.salary_advance || 0)+Number(l.employee_advance_recovery || 0),0)),total_net:round2(lines.reduce((n,l)=>n+Number(l.net_pay || 0),0))});
function requestedPay(snapshot){
  const amounts=payslipAmounts({base_salary:snapshot.employee_source_base_salary,variable_pay:snapshot.sales_earnings?.commission||0});
  return {amounts,requested:{requested_base_salary:amounts.base_salary,requested_gross_pay:amounts.gross_pay,requested_net_pay:amounts.net_pay}};
}

async function paymentsFor(stores,runId) {return readRecords(stores.Payment,{payment_type:'salary_payment',payroll_run_id:runId,status:'posted'});}
function settlement(lines,payments) {
  const result=lines.map(line=>{
    const imported=(line.prior_salary_payments||[]).reduce((n,p)=>n+payrollMoney(p.amount),0);
    const paid=round2(payments.filter(p=>p.payroll_line_id===line.id).reduce((n,p)=>n+payrollMoney(p.amount),imported)),net=payrollMoney(line.net_pay ?? 0);
    if(paid>net)throw Error('An employee payroll balance needs payment reconciliation.');
    return {...line,amount_paid:paid,outstanding_amount:round2(net-paid),payment_status:paid===net?'paid':paid>0?'partially_paid':'unpaid'};
  });
  return {lines:result,total_paid:round2(result.reduce((n,l)=>n+l.amount_paid,0)),total_outstanding:round2(result.reduce((n,l)=>n+l.outstanding_amount,0))};
}
export async function payrollWorkspace(stores,context,runId='') {
  const role=access(context),query=role==='admin'?{}:{status:'posted',payroll_workflow_version:2};
  const runs=(await readRecords(stores.PayrollRun,query)).sort((a,b)=>
    payrollRunMonth(b).localeCompare(payrollRunMonth(a)) || String(b.created_date || '').localeCompare(String(a.created_date || '')));
  const businessDay=today();
  const currentMonth=businessDay.slice(0,7);
  const reviewMonth=payrollReviewMonth(businessDay);
  let run;
  if(runId) {
    run=await stores.PayrollRun.get(runId);
  } else if(role==='admin' && reviewMonth!==currentMonth) {
    run=runs.find(row=>payrollRunMonth(row)===reviewMonth);
  } else {
    run=runs.find(row=>payrollRunMonth(row) && payrollRunMonth(row)<=currentMonth) || runs.at(-1);
  }
  if(runId && (!run || role!=='admin' && (run.status!=='posted' || run.payroll_workflow_version!==2)))throw forbidden('Choose an approved payroll run.');
  const [lines,payments,treasury,accounts,history,staff,advances]=await Promise.all([
    run?readRecords(stores.PayrollLine,{payroll_id:run.id}):[],run?paymentsFor(stores,run.id):[],
    readRecords(stores.TreasuryAccount),readRecords(stores.Account),
    run?readRecords(stores.AuditLog,{module:'payroll',entity_id:run.id}):[],payrollEmployeeData(stores,role==='admin'&&run&&openStatuses.includes(run.status)?payrollRunMonth(run):''),payrollAdvances(stores),
  ]);
  const paid=settlement(lines,payments),treasuryIds=new Set(treasury.map(t=>t.gl_account_id));
  paid.lines=paid.lines.map(line=>{const current=staff.byId.get(line.employee_id)?.snapshot;return {...line,employee_role:current?.employee_role||line.employee_role,employee_role_label:current?.employee_role_label||line.employee_role_label,employee_role_rank:current?.employee_role_rank??line.employee_role_rank,employee_current_name:current?.employee_name||line.employee_name,employee_current_base_salary:current?.employee_source_base_salary??line.employee_source_base_salary,employee_current_fingerprint:current?.employee_source_fingerprint,employee_data_changed:openStatuses.includes(run.status)&&employeePayrollChanged(line,current)};}).sort(payrollHierarchy);

  const visibleAdvances=visibleTreasuryDocuments(role,advances,treasury);
  const available=new Map();
  for(const advance of visibleAdvances)if(advance.status==='posted')available.set(advance.party_id,round2((available.get(advance.party_id)||0)+advanceBalance(advance)));
  const employeeList=staff.rows.filter(({employee})=>employee.status==='active' && (role==='admin'||visibleAdvances.some(p=>p.party_id===employee.id)));
  const priorPostings=role==='admin' && run && run.status!=='posted' ? await priorSalaryPostings(stores,accounts,payrollRunMonth(run),treasury) : null;
  const visibleLines=paid.lines.map(line=>{
    const visible={...line,available_advance:available.get(line.employee_id)||0};
    const startAfterMonth=staff.byId.get(line.employee_id)?.startAfterMonth;
    if(startAfterMonth)visible.start_after_payroll_month=startAfterMonth;
    if(role!=='admin'&&line.sales_earnings){const {sources,...amounts}=line.sales_earnings;visible.sales_earnings=amounts;}
    return visible;
  });
  return {role,runs,employee_count:staff.rows.length,run:run?{...run,total_paid:paid.total_paid,total_outstanding:paid.total_outstanding}:null,lines:visibleLines,payments:visibleTreasuryDocuments(role,payments,treasury).map(p=>role==='admin'?p:({...p,receipt_posting_snapshot:undefined})),
    advance_employees:employeeList.map(({employee})=>({id:employee.id,name:employee.full_name,outstanding_advance:available.get(employee.id)||0})),
    prior_salary_postings:priorPostings,
    advances:visibleAdvances.map(p=>({id:p.id,party_id:p.party_id,party_name:p.party_name,payroll_advance_kind:p.payroll_advance_kind,status:p.status,amount:Number(p.amount),payment_date:p.payment_date||'',reference:p.reference||p.payroll_advance_authorization_reference,treasury_account_name:p.treasury_account_name||'',remaining_amount:advanceBalance(p)})),
    treasury_accounts:treasury.filter(t=>canUseTreasury(role,t) && t.is_active===true && ['cash','petty_cash','bank','mobile_money'].includes(t.account_type)).map(t=>({id:t.id,name:t.name,account_type:t.account_type,balance:t.balance})),
    accounts:accounts.filter(a=>active(a) && !treasuryIds.has(a.id) && !a.is_treasury && a.account_number!=='1050' && ['asset','liability'].includes(a.account_type)).map(a=>({id:a.id,name:a.name,account_number:a.account_number,account_type:a.account_type})),
    history:history.filter(e=>e.audit_source!=='client_reported').sort((a,b)=>String(b.created_date || '').localeCompare(String(a.created_date || '')) || String(a.id).localeCompare(String(b.id))).map(e=>({id:e.id,action:e.action,description:e.description,reason:e.reason,user_id:e.user_id,user_name:e.user_name,created_date:e.created_date}))};
}
async function log(stores,context,run,action,description,extra={}) {
  await stores.AuditLog.create({action,module:'payroll',entity_type:'PayrollRun',entity_id:run.id,user_id:context.user.id,user_name:label(context),actor_employee_id:context.employee?.id || '',description,...extra});
}
async function assertUniquePayrollMonth(stores,periodName,runId='') {
  const [year,month]=periodName.split('-').map(Number);
  const matches=await stores.PayrollRun.filter({$or:[{period_name:periodName},{year,month}]},'id',2);
  if(matches.some(row=>row.id!==runId))throw conflict('A payroll run already exists for this period. Open that run instead.');
}
function matchesPayrollJournal(journal,sourceType,id) {
  return journal?.status==='posted' && !journal.reversed_by_journal && journal.source_module==='payroll' &&
    journal.source_document_type===sourceType && journal.source_document_id===id;
}
function salaryMatchFingerprint(body) {
  if(!body.priorSalaryToken && !body.priorSalaryMatches?.length)return '';
  if(!Array.isArray(body.priorSalaryMatches))throw Error('Allocate each original salary payment in full.');
  const matches=body.priorSalaryMatches.map(m=>[m?.sourceLineId,m?.employeeId,Number(m?.amount)])
    .sort((a,b)=>String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
  return hash([body.priorSalaryToken,matches]);
}
async function bookPayroll(stores,context,run,body) {
  if(run.status==='posted') {
    const journal=run.journal_id && await stores.JournalEntry.get(run.journal_id);
    if(!matchesPayrollJournal(journal,'PayrollRun',run.id))throw Error('This payroll posting needs reconciliation.');
    if((run.prior_salary_match_fingerprint||'')!==salaryMatchFingerprint(body))throw conflict('Payroll changed in another window. Reload the payslips before continuing.');
    return run;
  }
  revision(run,body);
  if(![...openStatuses,'approved'].includes(run.status))throw Error('Only reviewed, unposted payroll can be approved.');
  const lines=await readRecords(stores.PayrollLine,{payroll_id:run.id});
  if(!lines.length || lines.length!==Number(run.employee_count) || lines.some(l=>!l.payroll_reviewed_by || !l.payroll_reviewed_at || l.payroll_review_revision!==l.payroll_line_revision))throw Error('Open, review and save every employee payslip before approval.');
  for(const l of lines){const calculated=payslipAmounts(l);if(calculated.gross_pay!==Number(l.gross_pay) || calculated.net_pay!==Number(l.net_pay) || Number(l.loan_repayment || 0) || Number(l.salary_advance || 0))throw Error('The reviewed payslip amounts do not reconcile.');}
  const serviceMonth=payrollRunMonth(run);
  if(!serviceMonth)throw Error('Choose a valid payroll month and year.');
  await assertUniquePayrollMonth(stores,serviceMonth,run.id);
  const currentStaff=await payrollEmployeeData(stores,serviceMonth);
  if(lines.some(line=>employeePayrollChanged(line,currentStaff.byId.get(line.employee_id)?.snapshot)))throw conflict('Employee information changed. Update this payroll from employees and review the affected payslips before approval.');
  const totals=total(lines);
  if(['employee_count','total_gross','total_deductions','total_net'].some(k=>Number(run[k])!==totals[k]) || totals.total_gross<=0)throw Error('Payroll totals changed. Review the employee payslips again.');
  const approvalDate=today(),date=body.accrualDate===undefined?approvalDate:body.accrualDate;
  if(serviceMonth>approvalDate.slice(0,7))throw Error('Future-month payroll cannot be approved before the earned month begins.');
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T12:00:00Z'))||new Date(date+'T12:00:00Z').toISOString().slice(0,10)!==date||date.slice(0,7)!==serviceMonth||date>approvalDate)throw Error('Review an explicit accrual date within the payroll month, no later than today.');
  await period(stores,date);
  const [accounts,treasury]=await Promise.all([readRecords(stores.Account),readRecords(stores.TreasuryAccount)]);
  const prior=await priorSalaryPostings(stores,accounts,serviceMonth,treasury);
  const priorByEmployee=verifySalaryMatches(prior,body,lines,date);
  const expenses=accounts.filter(a=>a.account_number==='6100'),expense=expenses[0],plan=accruedSalariesPlan(accounts,treasury),treasuryIds=new Set(treasury.map(t=>t.gl_account_id));
  if(expenses.length!==1 || !active(expense) || expense.account_type!=='expense' || expense.normal_balance!=='debit' || expense.is_treasury || treasuryIds.has(expense.id) || expense.currency && expense.currency!=='XAF')throw Error('Configure an active 6100 salary expense account.');
  if(new Set(lines.map(line=>line.employee_id)).size!==lines.length)throw Error('Reconcile duplicate employee lines before posting monthly payroll.');
  const recoveries=new Map(),advances=lines.some(l=>Number(l.employee_advance_recovery)>0)?await payrollAdvances(stores):[];
  const postings=[];
  const entry=(a,debit,credit,l,description)=>({account_id:a.id,account_number:a.account_number,account_name:a.name,debit,credit,party_type:'employee',party_id:l.employee_id,description:l.employee_name+' — '+description});
  for(const l of lines) {
    if(l.gross_pay)postings.push(entry(expense,l.gross_pay,0,l,'Earned salary '+serviceMonth));
    for(const [field,idField,allowedTypes] of [['statutory_deductions','statutory_payable_account_id',['liability']],['other_deductions','other_deduction_account_id',['asset','liability']]])if(Number(l[field])>0) {
      const a=accounts.find(a=>a.id===l[idField]);
      if(!active(a) || a.id===plan.payable.id || a.id===plan.parent?.id || isEmployeeAdvanceAccount(a) || treasuryIds.has(a.id) || a.is_treasury || a.account_number==='1050' || !allowedTypes.includes(a.account_type) || a.normal_balance!==(a.account_type==='asset'?'debit':'credit'))throw Error('Choose active non-cash deduction accounts separate from salaries payable and tracked employee advances for every withholding.');
      postings.push(entry(a,0,l[field],l,field==='statutory_deductions'?'Statutory withholding':'Authorized deduction / recovery'));
    }
    if(Number(l.employee_advance_recovery)>0){
      const allocations=await allocateAdvances(stores,advances,l,date);
      recoveries.set(l.id,allocations);
      for(const allocation of allocations){
        const asset=accounts.find(a=>a.id===allocation.account_id);
        if(!active(asset)||asset.account_type!=='asset'||asset.normal_balance!=='debit'||asset.is_treasury||treasuryIds.has(asset.id)||asset.currency&&asset.currency!=='XAF')throw Error('Review the original employee advance asset account before recovery.');
        postings.push(entry(asset,0,allocation.amount,l,'Recovery of employee advance '+allocation.payment_id));
      }
    }
  }
  const existing=await stores.JournalEntry.filter({source_document_id:run.id,status:{$in:['posted','reversed']}},'id',1);
  if(run.journal_id || existing.length)throw Error('This payroll already has a journal. Reconcile the earlier posting before approval.');
  const payable=await accruedSalariesAccount(stores,plan);
  for(const l of lines){
    if(l.net_pay)postings.push(entry(payable,0,l.net_pay,l,'Net salary payable '+serviceMonth));
    for(const match of priorByEmployee.get(l.employee_id)||[]){
      const wageAccount=accounts.find(a=>a.id===match.account_id);
      const description='Salary already paid · '+match.journal_number;
      postings.push(entry(payable,match.amount,0,l,description),entry(wageAccount,0,match.amount,l,description));
    }
  }
  const {journal}=await postJournal({entities:stores},{entryDate:date,description:`Payroll ${serviceMonth}`,sourceModule:'payroll',sourceDocumentType:'PayrollRun',sourceDocumentId:run.id,userId:context.user.id,lines:postings});
  const now=new Date().toISOString();
  for(const original of prior?.journals||[]){
    await stores.JournalEntry.update(original.id,{payroll_matched_run_id:run.id,payroll_matched_journal_id:journal.id});
  }
  for(const l of lines){
    const allocations=recoveries.get(l.id)||[];
    if(allocations.length)await recordAdvanceOffsets(stores,l,allocations,run,journal,date);
    const earlier=priorByEmployee.get(l.employee_id)||[],paid=round2(earlier.reduce((n,p)=>n+p.amount,0));
    await stores.PayrollLine.update(l.id,{status:paid>0 && paid===Number(l.net_pay)?'paid':'approved',payroll_approved_by:context.user.id,payroll_approved_name:label(context),payroll_approved_at:now,payroll_payable_account_id:payable.id,...(allocations.length&&{employee_advance_allocations:allocations}),prior_salary_payments:earlier,amount_paid:paid,outstanding_amount:round2(l.net_pay-paid)});
  }
  const paid=prior?.amount||0,outstanding=round2(totals.total_net-paid);
  const saved=await stores.PayrollRun.update(run.id,{status:'posted',period_name:serviceMonth,payroll_workflow_version:2,approved_by:context.user.id,approved_by_name:label(context),approved_at:now,payroll_posted_date:date,payroll_approval_date:approvalDate,payroll_payable_account_id:payable.id,journal_id:journal.id,prior_salary_match_fingerprint:salaryMatchFingerprint(body),total_paid:paid,total_outstanding:outstanding,payment_status:outstanding===0?'paid':paid?'partially_paid':'unpaid',payroll_revision:Number(run.payroll_revision || 0)+1});
  await log(stores,context,saved,'approve_payroll',`Approved reviewed payslips and recorded ${totals.total_net} XAF employee payable for ${serviceMonth}`,{payroll_approved_line_ids:lines.map(l=>l.id),prior_salary_matches:Object.fromEntries(priorByEmployee),journal_id:journal.id,payroll_accrual_date:date,payroll_approval_date:approvalDate});
  return saved;
}
async function paySalary(stores,context,body) {
  const role=access(context);
  if(role!=='cashier')throw forbidden('Only the Cashier can record salary payments after GM approval.');
  assertModule(context,'cashier');
  if(!/^[\w-]{16,80}$/.test(body.requestKey || ''))throw Error('Reopen the salary payment form for a valid save reference.');
  const key=context.user.id+':'+body.requestKey,payload=hash(body),previous=(await stores.Payment.filter({payroll_payment_key:key},'id',1))[0];
  if(previous){
    assertTreasuryAccess(role,await stores.TreasuryAccount.get(previous.treasury_account_id));
    if(previous.payroll_payment_payload!==payload)throw conflict('This salary payment reference belongs to different details.');
    const journal=previous.journal_id && await stores.JournalEntry.get(previous.journal_id);
    if(previous.status!=='posted' || !matchesPayrollJournal(journal,'PayrollPayment',previous.id))throw Error('This payroll posting needs reconciliation.');
    return {payment:previous,reused:true};
  }
  const line=await stores.PayrollLine.get(String(body.lineId || '')),run=line && await stores.PayrollRun.get(line.payroll_id);
  if(!run || run.status!=='posted' || run.payroll_workflow_version!==2 || !run.approved_by || !line.payroll_approved_by || !run.journal_id)throw Error('Choose a GM-approved payslip with a recorded employee payable. Legacy postings require accounting reconciliation.');
  const source=await stores.JournalEntry.get(run.journal_id);
  if(!matchesPayrollJournal(source,'PayrollRun',run.id))throw Error('The approved payroll journal needs reconciliation.');
  const amount=payrollMoney(body.amount),date=String(body.date || today()),reference=text(body.reference,'the payment receipt or transfer reference',200);
  const credit=await stores.JournalLine.filter({journal_id:source.id,account_id:run.payroll_payable_account_id,party_type:'employee',party_id:line.employee_id,credit:{$gt:0}},'id',2);
  if(credit.length!==1 || credit[0].status!=='posted' || Number(credit[0].credit)!==Number(line.net_pay) || Number(credit[0].debit)!==0)throw Error('The approved payroll journal needs reconciliation.');
  const paymentFloor=payrollPaymentDateFloor(run);
  if(amount<=0 || !paymentFloor || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date+'T12:00:00Z').toISOString().slice(0,10)!==date || date>today() || date<paymentFloor)throw Error('Choose a positive payment and a valid date on or after payroll approval, no later than today.');
  await period(stores,date);
  const paid=settlement([line],await paymentsFor(stores,run.id)).lines[0];
  if(amount>paid.outstanding_amount)throw conflict('This payment exceeds the employee outstanding salary. Reload the payslip.');
  const account=await stores.TreasuryAccount.get(String(body.accountId || '')),cash=account && await stores.Account.get(account.gl_account_id),payable=await stores.Account.get(run.payroll_payable_account_id);
  assertTreasuryAccess(role,account);
  if(!account || account.is_active!==true || !['cash','petty_cash','bank','mobile_money'].includes(account.account_type) || !active(cash) || cash.account_type!=='asset' || cash.normal_balance!=='debit' || !active(payable) || payable.account_type!=='liability' || payable.normal_balance!=='credit' || line.payroll_payable_account_id!==payable.id || cash.id===payable.id)throw Error('Choose an active treasury account with its own cash/bank asset account and a valid salary payable account.');
  if(amount>payrollMoney(account.balance) || amount>payrollMoney(cash.balance))throw Error('Insufficient available funds in the selected treasury account. You can record a smaller partial payment.');
  const referenceKey=hash([line.id,account.id,reference.toUpperCase()]);
  if((await stores.Payment.filter({payroll_reference_key:referenceKey,status:'posted'},'id',1)).length)throw conflict('This receipt or transfer reference was already used for this employee payslip.');
  const now=new Date().toISOString(),number='SAL-'+crypto.randomUUID().slice(0,12).toUpperCase();
  const payment=await stores.Payment.create({payment_number:number,payment_type:'salary_payment',party_type:'employee',party_id:line.employee_id,party_name:line.employee_name,payment_date:date,amount,status:'posted',payment_method:account.account_type==='bank'?'bank_transfer':account.account_type==='mobile_money'?'mobile_money':'cash',treasury_account_id:account.id,treasury_account_name:account.name,account_id:cash.id,reference,payroll_run_id:run.id,payroll_line_id:line.id,payroll_payment_key:key,payroll_payment_payload:payload,payroll_reference_key:referenceKey,prepared_by:context.user.id,prepared_at:now,posted_by:context.user.id,posted_at:now,payroll_cashier_employee_id:context.employee.id,payroll_cashier_name:label(context)});
  const posted=await postJournal({entities:stores},{entryDate:date,description:`Salary payment ${run.period_name} — ${line.employee_name} / ${reference}`,sourceModule:'payroll',sourceDocumentType:'PayrollPayment',sourceDocumentId:payment.id,userId:context.user.id,lines:[{account_id:payable.id,account_number:payable.account_number,account_name:payable.name,debit:amount,credit:0,party_type:'employee',party_id:line.employee_id},{account_id:cash.id,account_number:cash.account_number,account_name:cash.name,debit:0,credit:amount}]});
  if(posted.reused)throw Error('The salary payment journal already exists. Reconcile this payment.');
  const tx=await stores.TreasuryTransaction.create({transaction_number:'TRX-'+crypto.randomUUID().slice(0,12).toUpperCase(),treasury_account_id:account.id,treasury_account_name:account.name,transaction_type:'expense',amount,transaction_date:date,description:`Salary ${run.period_name} — ${line.employee_name}`,reference,source:'payroll',source_document_id:payment.id,source_document_number:number,journal_id:posted.journal.id,payee:line.employee_name,payroll_run_id:run.id,payroll_line_id:line.id,created_by:context.user.id});
  await stores.TreasuryAccount.update(account.id,{balance:round2(Number(account.balance)-amount)});
  const saved=await stores.Payment.update(payment.id,{journal_id:posted.journal.id,treasury_transaction_id:tx.id});
  const state=settlement(await readRecords(stores.PayrollLine,{payroll_id:run.id}),await paymentsFor(stores,run.id));
  const current=state.lines.find(l=>l.id===line.id);
  await stores.PayrollLine.update(line.id,{amount_paid:current.amount_paid,outstanding_amount:current.outstanding_amount,status:current.outstanding_amount?'approved':'paid'});
  await stores.PayrollRun.update(run.id,{total_paid:state.total_paid,total_outstanding:state.total_outstanding,payment_status:state.total_outstanding===0?'paid':state.total_paid>0?'partially_paid':'unpaid'});
  await log(stores,context,run,'pay_salary',`${label(context)} paid ${amount} XAF to ${line.employee_name}; ${current.outstanding_amount} XAF remains`,{payroll_line_id:line.id,payroll_payment_id:saved.id,reference});
  return {payment:saved,amount_paid:current.amount_paid,outstanding_amount:current.outstanding_amount};
}
export async function payrollAction(stores,context,body) {
  if(!body || typeof body!=='object' || Array.isArray(body))throw Error('Enter a valid payroll request.');
  if(body.action==='pay')return paySalary(stores,context,body);
  if(body.action==='authorizeAdvance')return authorizePayrollAdvance(stores,context,body);
  if(body.action==='disburseAdvance')return disbursePayrollAdvance(stores,context,body);
  access(context,true);
  if(['create','recalculate'].includes(body.action)) {
    const existing=body.action==='recalculate'?await stores.PayrollRun.get(String(body.runId || '')):null;
    if(body.action==='recalculate' && (!existing || !openStatuses.includes(existing.status)))throw Error('Only an unapproved payroll run can be recalculated.');
    if(existing)revision(existing,body);
    const previous=existing?await readRecords(stores.PayrollLine,{payroll_id:existing.id}):[];
    if(previous.some(l=>l.payroll_reviewed_by))throw Error('Reviewed payslips retain their adjustments. Edit the payslip instead of recalculating the run.');
    if(!existing && !/^[\w-]{16,80}$/.test(body.requestKey || ''))throw Error('A valid payroll save reference is required.');
    const month=Number(existing?.month ?? body.month),year=Number(existing?.year ?? body.year);
    if(!Number.isInteger(month) || month<1 || month>12 || !Number.isInteger(year) || year<2000 || year>2200)throw Error('Choose a valid payroll month and year.');
    const period_name=`${year}-${String(month).padStart(2,'0')}`;
    const reused=!existing && (await stores.PayrollRun.filter({payroll_request_key:body.requestKey},'id',1))[0];
    if(reused){if(payrollRunMonth(reused)!==period_name)throw conflict('This save reference belongs to another payroll period.');return reused;}
    await assertUniquePayrollMonth(stores,period_name,existing?.id);
    const staff=await payrollEmployeeData(stores,period_name);
    const retained=previous.filter(line=>staff.byId.get(line.employee_id)?.startAfterMonth);
    const lines=staff.rows.filter(row=>row.eligibleForDraft).map(({employee,snapshot})=>{
      const {amounts,requested}=requestedPay(snapshot);
      return {...amounts,...requested,...snapshot,employee_id:employee.id,payroll_line_revision:0,status:'calculated'};
    });
    if(!lines.length&&!retained.length)throw Error('No active employees qualify for this payroll month.');
    const changes={period_name,month,year,status:'calculated',...total([...lines,...retained]),payroll_workflow_version:2,payroll_revision:Number(existing?.payroll_revision || 0)+1,approved_by:'',approved_at:'',...(existing?{}:{payroll_request_key:body.requestKey,created_by:context.user.email})};
    const run=existing?await stores.PayrollRun.update(existing.id,changes):await stores.PayrollRun.create(changes);
    if(existing)await stores.PayrollLine.deleteMany({payroll_id:existing.id,...(retained.length?{id:{$nin:retained.map(line=>line.id)}}:{})});
    if(lines.length)await stores.PayrollLine.bulkCreate(lines.map(l=>({...l,payroll_id:run.id})));
    await log(stores,context,run,'calculate_payroll',`Prepared salary requests ${period_name}; statutory amounts require individual review`);return run;
  }
  const run=await stores.PayrollRun.get(String(body.runId || ''));if(!run)throw Error('Choose an existing payroll run.');
  if(body.action==='syncEmployees'){
    if(!openStatuses.includes(run.status))throw Error('Approved payroll and salary payments keep their recorded employee information.');
    revision(run,body);
    const staff=await payrollEmployeeData(stores,payrollRunMonth(run)),lines=await readRecords(stores.PayrollLine,{payroll_id:run.id});
    let added=0,updated=0;
    for(const row of staff.rows){
      const {employee,snapshot}=row,line=lines.find(line=>line.employee_id===employee.id);
      if(!line&&!row.eligibleForDraft)continue;
      if(line?.employee_source_fingerprint===snapshot.employee_source_fingerprint)continue;
      const {amounts,requested}=requestedPay(snapshot);
      if(!line){
        await stores.PayrollLine.create({...amounts,...requested,...snapshot,employee_id:employee.id,payroll_id:run.id,payroll_line_revision:0,status:'calculated'});
        added++;continue;
      }
      let values=amounts;
      if(line.payroll_reviewed_by||line.adjustment_reason){
        // Preserve documented adjustments. Refresh the sales portion only if the
        // reviewer used the calculated amount; never add a second commission.
        const autoVariable=Number(line.variable_pay||0)===Number(line.sales_earnings?.commission||0);
        const delta=Math.round((amounts.variable_pay-Number(line.variable_pay||0))*100);
        values=autoVariable&&delta&&Math.round(Number(line.net_pay)*100)+delta>=0
          ? {variable_pay:amounts.variable_pay,gross_pay:round2(Number(line.gross_pay)+delta/100),net_pay:round2(Number(line.net_pay)+delta/100)} : {};
      }
      // Retain all historical amounts when the employee's recorded start falls after this month.
      const refreshedPay=row.startAfterMonth?{}:{...values,...requested};
      await stores.PayrollLine.update(line.id,{...refreshedPay,...snapshot,payroll_reviewed_by:'',payroll_reviewed_at:'',payroll_review_revision:null,payroll_line_revision:Number(line.payroll_line_revision||0)+1,status:'calculated'});
      updated++;
    }
    if(!added&&!updated)return {run,reused:true,added,updated};
    const all=await readRecords(stores.PayrollLine,{payroll_id:run.id}),saved=await stores.PayrollRun.update(run.id,{...total(all),status:'calculated',payroll_workflow_version:2,payroll_revision:Number(run.payroll_revision||0)+1});
    await log(stores,context,saved,'sync_payroll_employees',`Updated payroll from current employee records: ${added} added, ${updated} refreshed. Existing reviewed amounts retained for renewed review.`,{added,updated,retained_employee_ids:lines.filter(line=>!staff.byId.get(line.employee_id)?.eligibleForDraft).map(line=>line.employee_id)});
    return {run:saved,added,updated};
  }
  if(body.action==='reviewLine') {
    if(!openStatuses.includes(run.status))throw Error('Approved payslip amounts are locked. Retain their accounting and payment history.');
    revision(run,body);
    const line=await stores.PayrollLine.get(String(body.lineId || ''));
    const staff=await payrollEmployeeData(stores,payrollRunMonth(run)),source=staff.byId.get(line?.employee_id)?.snapshot;
    if(body.expectedEmployeeFingerprint&&body.expectedEmployeeFingerprint!==source?.employee_source_fingerprint)throw conflict('This employee record changed while the payslip was open. Refresh payroll before reviewing it.');
    if(!line || line.payroll_id!==run.id)throw Error('Choose a payslip belonging to this payroll run.');
    if((source?.sales_earnings||line.sales_earnings)&&source?.employee_source_fingerprint!==line.employee_source_fingerprint)throw conflict('Update payroll from employees to review the current sales commission.');
    const input=body.changes,fields=[...PAYSLIP_MONEY_FIELDS,'employee_advance_recovery','statutory_payable_account_id','other_deduction_account_id','deduction_basis','adjustment_reason','adjustment_reference','attendance_notes','performance_notes','unpaid_days','late_minutes','unpaid_time_eligible','statutory_reviewed'];
    if(!input || typeof input!=='object' || Array.isArray(input) || PAYSLIP_MONEY_FIELDS.some(k=>!Object.hasOwn(input,k)) || Object.keys(input).some(k=>!fields.includes(k)))throw Error('Change only editable payslip details.');
    const values=payslipAmounts(input),reason=text(input.adjustment_reason,'a payslip review or adjustment explanation'),reference=text(input.adjustment_reference,'a contract, attendance or payroll evidence reference',200);
    if(input.statutory_reviewed!==true)throw Error('Confirm the statutory deduction amount against the applicable payroll calculation, including zero when appropriate.');
    if(values.unpaid_time_amount>0 && (input.unpaid_time_eligible!==true || !String(input.attendance_notes || '').trim()))throw Error('Validate unpaid working time and its evidence. Approved or protected leave is not an absence deduction.');
    if(values.other_deductions>0 && (!['advance_recovery','loan_repayment','court_order','other_statutory'].includes(input.deduction_basis) || !input.other_deduction_account_id))throw Error('Choose the documented legal recovery/withholding basis and its ledger account. Disciplinary fines are not payroll deductions.');
    if(values.statutory_deductions>0 && !input.statutory_payable_account_id)throw Error('Choose the statutory deductions payable account.');
    if(values.other_deductions>0 && (input.deduction_basis==='advance_recovery'||isEmployeeAdvanceAccount(await stores.Account.get(input.other_deduction_account_id))))throw Error('Use the employee advance recovery amount to offset a documented advance.');
    if(values.employee_advance_recovery>0){
      const available=eligibleAdvances(await payrollAdvances(stores),line.employee_id,today()).reduce((sum,payment)=>sum+Math.round(advanceBalance(payment)*100),0);
      if(Math.round(values.employee_advance_recovery*100)>available)throw Error('The recovery exceeds this employee’s available advance.');
    }
    const unpaidDays=payrollMoney(input.unpaid_days ?? 0),lateMinutes=payrollMoney(input.late_minutes ?? 0);
    const calendarDays=new Date(Date.UTC(Number(run.year),Number(run.month),0)).getUTCDate();
    if(unpaidDays>calendarDays || lateMinutes>calendarDays*24*60 || !Number.isInteger(lateMinutes))throw Error('Enter valid attendance days and whole late minutes for this month.');
    for(const key of ['attendance_notes','performance_notes'])if(typeof (input[key] ?? '')!=='string' || String(input[key] || '').length>2000)throw Error('Keep attendance and performance notes under 2,000 characters.');
    const next=Number(line.payroll_line_revision || 0)+1,now=new Date().toISOString();
    const changes={...values,...(source||{}),loan_repayment:0,salary_advance:0,statutory_payable_account_id:input.statutory_payable_account_id || '',other_deduction_account_id:input.other_deduction_account_id || '',deduction_basis:input.deduction_basis || '',adjustment_reason:reason,adjustment_reference:reference,attendance_notes:input.attendance_notes || '',performance_notes:input.performance_notes || '',unpaid_days:unpaidDays,late_minutes:lateMinutes,unpaid_time_eligible:input.unpaid_time_eligible===true,statutory_reviewed:true,payroll_line_revision:next,payroll_review_revision:next,payroll_reviewed_by:context.user.id,payroll_reviewed_name:label(context),payroll_reviewed_at:now,status:'calculated',requested_base_salary:line.requested_base_salary ?? line.base_salary,requested_gross_pay:line.requested_gross_pay ?? line.gross_pay,requested_net_pay:line.requested_net_pay ?? line.net_pay};
    const saved=await stores.PayrollLine.update(line.id,changes),all=await readRecords(stores.PayrollLine,{payroll_id:run.id});
    const updated=await stores.PayrollRun.update(run.id,{...total(all),status:'calculated',payroll_revision:Number(run.payroll_revision || 0)+1,payroll_workflow_version:2});
    await log(stores,context,run,'review_payslip',`Reviewed ${line.employee_name}: ${saved.net_pay} XAF net`,{reason,payroll_line_id:line.id,reference,payroll_before_values:line,payroll_after_values:saved});return {line:saved,run:updated};
  }
  if(body.action==='reject') {
    if(![...openStatuses,'approved'].includes(run.status))throw Error('Only unposted payroll can be returned for correction.');revision(run,body);
    if(run.journal_id || (await stores.JournalEntry.filter({source_document_id:run.id,status:'posted'},'id',1)).length || (await paymentsFor(stores,run.id)).length)throw Error('This payroll has accounting or payment history and cannot be reopened.');
    const reason=text(body.reason,'a payroll rejection reason');
    for(const line of await readRecords(stores.PayrollLine,{payroll_id:run.id}))await stores.PayrollLine.update(line.id,{payroll_reviewed_by:'',payroll_reviewed_at:'',payroll_review_revision:null});
    const saved=await stores.PayrollRun.update(run.id,{status:'draft',approved_by:'',approved_at:'',notes:reason,payroll_revision:Number(run.payroll_revision || 0)+1});
    await log(stores,context,run,'reject_payroll',`Returned ${run.period_name} for correction`,{reason});return saved;
  }
  if(['approve','post'].includes(body.action))return bookPayroll(stores,context,run,body);
  throw Error('Unsupported payroll action.');
}
