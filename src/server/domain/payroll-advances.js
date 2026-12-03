import {createHash} from 'node:crypto';
import {payrollMoney} from '../../lib/payroll-values.js';
import {assertTreasuryAccess} from '../../lib/treasury-access.js';
import {requireActiveContext,forbidden} from '../access.js';
import {assertModule} from './role-catalogue.js';
import {readRecords} from './commercial-workspace.js';
import {journalDate} from './journal-validation.js';
import {postJournal,round2,today} from './field-ops.js';
import {employeeAdvancesAccount} from './payroll-ledger-accounts.js';

const digest=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const allowedKinds=['salary_advance','employee_overdraft'];
const conflict=message=>Object.assign(Error(message),{status:409});
const normalizedRef=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();

function requirePayrollRole(context,expected) {
  const role=requireActiveContext(context);
  if(role!==expected||!context.user?.id||expected==='cashier'&&!context.employee?.id)throw forbidden(expected==='admin'?'The General Manager authorizes employee advances.':'Only the Cashier can disburse an approved employee advance.');
  assertModule({...context,role},'payroll');
  return role;
}

function reference(value) {
  if(typeof value!=='string'||value.trim().length<3||value.trim().length>200)throw Error('Enter the advance authorization or payment reference.');
  return value.trim();
}

function requestKey(body) {
  if(typeof body.requestKey!=='string'||!/^[\w-]{16,80}$/.test(body.requestKey))throw Error('Reopen the employee advance form for a valid save reference.');
  return body.requestKey;
}

function approvalDigest(payment) {
  return digest([payment.party_id,payment.payroll_advance_kind,Number(payment.amount),payment.payroll_advance_authorization_reference,payment.approved_by]);
}

async function verifiedApproval(stores,payment) {
  if(!payment || payment.payment_type!=='salary_payment'||payment.party_type!=='employee'||!payment.party_id||!allowedKinds.includes(payment.payroll_advance_kind)||!payment.approved_by||!payment.approved_at||payrollMoney(payment.amount)<=0)return false;
  const approval=await stores.AuditLog.get('PAA-'+payment.id);
  return approval?.action==='authorize_payroll_advance'&&approval.audit_source==='server_verified'&&approval.entity_type==='Payment'&&approval.entity_id===payment.id&&approval.user_id===payment.approved_by&&approval.payroll_approval_digest===approvalDigest(payment);
}

export async function verifiedPayrollAdvance(stores,payment) {
  if(payment?.status!=='posted'||!payment.journal_id||!payment.treasury_transaction_id||!payment.employee_advance_account_id||!payment.account_id||payment.employee_advance_account_id===payment.account_id||!await verifiedApproval(stores,payment))return false;
  const [journal,lines,tx]=await Promise.all([
    stores.JournalEntry.get(payment.journal_id),readRecords(stores.JournalLine,{journal_id:payment.journal_id}),stores.TreasuryTransaction.get(payment.treasury_transaction_id),
  ]);
  const amount=Number(payment.amount);
  if(journal?.status!=='posted'||journal.reversed_by_journal||journal.source_module!=='payroll'||journal.source_document_type!=='PayrollAdvance'||journal.source_document_id!==payment.id||journal.entry_date!==payment.payment_date||Number(journal.total_debit)!==amount||Number(journal.total_credit)!==amount||lines.length!==2)return false;
  const debit=lines.find(line=>line.account_id===payment.employee_advance_account_id),credit=lines.find(line=>line.account_id===payment.account_id);
  return debit?.party_type==='employee'&&debit.party_id===payment.party_id&&Number(debit.debit)===amount&&Number(debit.credit||0)===0&&
    !!credit&&Number(credit.credit)===amount&&Number(credit.debit||0)===0&&
    tx?.journal_id===journal.id&&tx.source==='payroll'&&tx.source_document_id===payment.id&&tx.transaction_type==='expense'&&tx.treasury_account_id===payment.treasury_account_id&&tx.transaction_date===payment.payment_date&&tx.reference===payment.reference&&Number(tx.amount)===amount;
}

export async function authorizePayrollAdvance(stores,context,body) {
  requirePayrollRole(context,'admin');
  const key=requestKey(body), amount=payrollMoney(body.amount), ref=reference(body.reference);
  if(!amount||!allowedKinds.includes(body.kind)||typeof body.employeeId!=='string'||!body.employeeId)throw Error('Choose an employee, advance type and positive amount.');
  const id='PAD-'+digest([context.user.id,key]).slice(0,40);
  const record={party_id:body.employeeId,payroll_advance_kind:body.kind,amount,payroll_advance_authorization_reference:ref,approved_by:context.user.id};
  const previous=await stores.Payment.get(id);
  if(previous){
    if(approvalDigest(previous)!==approvalDigest(record)||!await verifiedApproval(stores,previous))throw conflict('This approval reference was already used for different advance details.');
    return {payment:previous,reused:true};
  }
  const employee=await stores.Employee.get(body.employeeId);
  if(employee?.status!=='active')throw Error('Choose an active employee for this advance.');
  const refKey=digest([employee.id,normalizedRef(ref)]);
  if((await stores.Payment.filter({payroll_advance_authorization_key:refKey},'id',1)).length)throw conflict('This employee advance authorization reference has already been used.');
  const now=new Date().toISOString();
  const payment=await stores.Payment.create({...record,id,payment_number:'ADV-'+id.slice(4,16).toUpperCase(),payment_type:'salary_payment',party_type:'employee',party_name:employee.full_name,payment_date:today(),status:'approved',approved_at:now,prepared_by:context.user.id,payroll_advance_authorization_key:refKey});
  await stores.AuditLog.create({id:'PAA-'+id,action:'authorize_payroll_advance',module:'payroll',entity_type:'Payment',entity_id:id,user_id:context.user.id,actor_employee_id:context.employee?.id||'',description:'Authorized '+amount+' XAF for '+employee.full_name+' / '+ref,audit_source:'server_verified',payroll_approval_digest:approvalDigest(record)});
  return {payment,reused:false};
}

export async function disbursePayrollAdvance(stores,context,body) {
  const role=requirePayrollRole(context,'cashier'), key=requestKey(body), ref=reference(body.reference), date=journalDate(body.date);
  const payment=await stores.Payment.get(String(body.advanceId||''));
  if(!await verifiedApproval(stores,payment))throw Error('Select an authorized employee advance with its original approval.');
  if(payment.approved_by===context.user.id)throw forbidden('A separate cashier must disburse an approved advance.');
  const payload=digest([payment.id,body.accountId,date,ref,context.user.id]);
  if(payment.status==='posted'){
    if(payment.payroll_advance_disbursement_key!==key||payment.payroll_advance_disbursement_payload!==payload||!await verifiedPayrollAdvance(stores,payment))throw conflict('This employee advance has already been disbursed. Review the original payment.');
    return {payment,reused:true};
  }
  if(payment.status!=='approved'||date>today())throw Error('Select an approved advance and an actual payment date no later than today.');
  const [employee,treasury,periods]=await Promise.all([stores.Employee.get(payment.party_id),stores.TreasuryAccount.get(String(body.accountId||'')),readRecords(stores.AccountingPeriod,{start_date:{$lte:date},end_date:{$gte:date}})]);
  if(employee?.status!=='active')throw Error('Review this advance before disbursing to an inactive employee.');
  if(!periods.length||periods.some(period=>period.status!=='open'))throw Error('An open accounting period is required on the actual advance payment date.');
  assertTreasuryAccess(role,treasury);
  if(treasury?.is_active!==true||!['cash','petty_cash','bank','mobile_money'].includes(treasury.account_type))throw Error('Select an active payroll treasury account.');
  const cash=await stores.Account.get(treasury.gl_account_id);
  const amount=payrollMoney(payment.amount);
  if(!cash||cash.account_type!=='asset'||cash.normal_balance!=='debit'||cash.is_active===false||cash.is_posting===false||cash.currency&&cash.currency!=='XAF')throw Error('Review the treasury cash account before disbursing.');
  if(payrollMoney(treasury.balance)<amount||payrollMoney(cash.balance)<amount)throw Error('Insufficient funds for this employee advance.');
  const refKey=digest([treasury.id,normalizedRef(ref)]);
  const [used,otherRequest,transactions]=await Promise.all([
    stores.Payment.filter({payroll_advance_cash_reference:refKey},'id',1),
    stores.Payment.filter({payroll_advance_disbursement_key:key},'id',1),
    readRecords(stores.TreasuryTransaction,{treasury_account_id:treasury.id}),
  ]);
  if(otherRequest.length)throw conflict('This save reference has already been used for another advance disbursement.');
  if(used.length||transactions.some(tx=>normalizedRef(tx.reference)===normalizedRef(ref)))throw conflict('This treasury payment reference has already been recorded.');
  const asset=await employeeAdvancesAccount(stores);
  if(asset.id===cash.id)throw Error('Employee advances require a separate employee receivable account.');
  const description=(payment.payroll_advance_kind==='employee_overdraft'?'Employee overdraft':'Salary advance')+' — '+payment.party_name+' / '+ref;
  const {journal,reused}=await postJournal({entities:stores},{entryDate:date,description,sourceModule:'payroll',sourceDocumentType:'PayrollAdvance',sourceDocumentId:payment.id,userId:context.user.id,lines:[
    {account_id:asset.id,debit:amount,credit:0,party_type:'employee',party_id:payment.party_id},
    {account_id:cash.id,debit:0,credit:amount},
  ]});
  if(reused)throw conflict('The advance already has a journal. Reconcile the original disbursement.');
  const tx=await stores.TreasuryTransaction.create({transaction_number:'TRX-'+payment.payment_number,treasury_account_id:treasury.id,treasury_account_name:treasury.name,transaction_type:'expense',amount,transaction_date:date,description,reference:ref,source:'payroll',source_document_id:payment.id,source_document_number:payment.payment_number,journal_id:journal.id,payee:payment.party_name,created_by:context.user.id});
  await stores.TreasuryAccount.update(treasury.id,{balance:round2(Number(treasury.balance)-amount)});
  const now=new Date().toISOString();
  const saved=await stores.Payment.update(payment.id,{status:'posted',payment_date:date,payment_method:treasury.account_type==='mobile_money'?'mobile_money':treasury.account_type==='bank'?'bank_transfer':'cash',reference:ref,account_id:cash.id,treasury_account_id:treasury.id,treasury_account_name:treasury.name,employee_advance_account_id:asset.id,journal_id:journal.id,treasury_transaction_id:tx.id,payroll_advance_disbursement_key:key,payroll_advance_disbursement_payload:payload,payroll_advance_cash_reference:refKey,payroll_advance_recovered:0,payroll_advance_outstanding:amount,posted_at:now,posted_by:context.user.id,disbursed_at:now,disbursed_by:context.user.id,payroll_cashier_employee_id:context.employee.id});
  await stores.AuditLog.create({action:'disburse_payroll_advance',module:'payroll',entity_type:'Payment',entity_id:payment.id,user_id:context.user.id,actor_employee_id:context.employee.id,description,audit_source:'server_verified',payroll_advance_journal_id:journal.id});
  return {payment:saved,reused:false};
}
