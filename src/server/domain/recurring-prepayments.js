import {createHash} from 'node:crypto';
import {requireActiveContext,forbidden} from '../access.js';
import {assertModule} from './role-catalogue.js';
import {readRecords} from './commercial-workspace.js';
import {postJournal,audit} from './field-ops.js';
import {journalDate,journalCents} from './journal-validation.js';
import {businessDate} from '../../lib/business-date.js';
import {isPayrollSalaryExpense} from '../../lib/payroll-values.js';
import {monthIndex,shiftMonth} from '../../lib/asset-schedule.js';
import {prepaidInstallments} from '../../lib/prepaid-expense-schedule.js';
import {recurringExpenseAccount} from '../../lib/recurring-expense-schedule.js';
import {recurringBillId,recurringPrepaidBillId,verifiedRecurringBill} from './recurring-bill-evidence.js';
import {resolvePrepaidAsset,isPrepaidAsset} from './recurring-prepayment-asset.js';
import {requestOpeningBillPayment,releaseOpeningBillPayment} from './opening-payments.js';
import {payableAccount,paymentTreasury,requireRecurringOpenPeriod} from './recurring-expenses.js';

export {isPrepaidAsset};
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const normalizedRef=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const conflict=message=>Object.assign(Error(message),{status:409});
const evidenceError=()=>Error('Reconcile the original prepaid bill, payment and approval before recognizing service.');
const ordinaryExpense=a=>recurringExpenseAccount(a)&&a.is_active!==false&&(!a.currency||a.currency==='XAF')&&!isPayrollSalaryExpense(a);
const termFields=['accountId','supplierId','payableAccountId','prepaidAccountId','treasuryAccountId','paymentDate','reference','startMonth','months','total'];
const termHash=terms=>digest(termFields.map(key=>terms[key]));
const serviceId=(id,month)=>'RE-SVC-'+digest([id,month]).slice(0,40);

function manage(context){
  const role=requireActiveContext(context);
  assertModule({...context,role},'accounting');
  if(role!=='admin')throw forbidden('Only administrators can authorize prepaid expenses.');
}

function normalizeRequest(body,today){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['action','requestKey',...termFields].includes(k))||
      !/^[\w-]{16,80}$/.test(body.requestKey||''))throw Error('Reopen the prepaid expense form for a valid save reference.');
  const get=(key,optional=false)=>{
    if(optional&&!body[key])return '';
    if(typeof body[key]!=='string'||!body[key].trim()||body[key].length>200)throw Error('Choose the accounts, supplier and payment reference for the prepayment.');
    return body[key].trim();
  };
  const terms={accountId:get('accountId'),supplierId:get('supplierId'),payableAccountId:get('payableAccountId'),prepaidAccountId:get('prepaidAccountId',true),
    treasuryAccountId:get('treasuryAccountId'),paymentDate:journalDate(body.paymentDate),reference:get('reference'),startMonth:get('startMonth'),
    months:Number(body.months),total:Number(body.total)};
  monthIndex(terms.startMonth);
  if(terms.paymentDate>today||terms.startMonth<terms.paymentDate.slice(0,7))throw Error('Use a payment date on or before today and coverage beginning in or after the payment month.');
  if(!['number','string'].includes(typeof body.months)||!['number','string'].includes(typeof body.total))throw Error('Enter a whole-XAF payment and a whole number of coverage months.');
  prepaidInstallments(terms.startMonth,terms.months,terms.total);
  return terms;
}

function rowsForBill(bill,today){
  if(!bill?.recurring_prepaid)return [];
  const t=bill.recurring_prepaid_terms, recognized=bill.recurring_prepaid_recognitions||{};
  const schedule=prepaidInstallments(t.startMonth,t.months,t.total);
  const remaining=t.total-schedule.reduce((n,r)=>n+(recognized[r.period]?r.amount:0),0);
  return schedule.map(({period,date,amount})=>{
    const journalId=recognized[period]||'';
    return {id:serviceId(bill.id,period),bill_id:bill.id,account_id:t.accountId,account_name:bill.recurring_account_name,account_number:bill.recurring_account_number,
      supplier_id:t.supplierId,supplier_name:bill.supplier_name,payable_account_id:t.payableAccountId,payable_account_name:bill.payable_account_name,
      period,bill_date:date,due_date:date,amount,balance:0,amount_paid:0,recognition_journal_id:journalId,
      status:journalId?'prepaid_recognized':date<=today?'prepaid_pending':'prepaid_future',
      prepaid_start_month:t.startMonth,prepaid_months:t.months,prepaid_total:t.total,prepaid_remaining:remaining,prepaid_reference:t.reference,
      prepaid_payment_date:t.paymentDate,prepaid_payment_journal_id:bill.recurring_prepaid_payment_journal_id||'',
      token:digest([bill.id,termHash(t),period,date,amount])};
  });
}
export function prepaidOccurrences(bills,today=businessDate()){
  return bills.filter(b=>b.recurring_prepaid===true).flatMap(b=>rowsForBill(b,today));
}
export function prepaidOccurrence(bills,accountId,month,today=businessDate(),{billId,supplierId}={}){
  const matches=bills.filter(b=>b.recurring_prepaid===true&&b.recurring_account_id===accountId&&(!billId||b.id===billId)&&
    (!supplierId||b.supplier_id===supplierId)&&b.recurring_period<=month&&
    shiftMonth(b.recurring_period,b.recurring_prepaid_terms.months)>month);
  if(matches.length>1)throw conflict('Select the specific prepaid bill for this supplier and service month.');
  return matches.length?rowsForBill(matches[0],today).find(r=>r.period===month):null;
}

async function assertAvailableCoverage(stores,t){
  const last=shiftMonth(t.startMonth,t.months-1);
  const monthlySources=prepaidInstallments(t.startMonth,t.months,t.total).map(r=>recurringBillId(t.accountId,r.period));
  const [bills,payments,transactions,supplierBills,priorJournals]=await Promise.all([
    readRecords(stores.Bill,{accounting_source:'recurring_expense',recurring_account_id:t.accountId}),
    readRecords(stores.Payment,{party_id:t.supplierId}),readRecords(stores.TreasuryTransaction,{treasury_account_id:t.treasuryAccountId}),
    readRecords(stores.Bill,{supplier_id:t.supplierId}),
    readRecords(stores.JournalEntry,{source_module:'recurring_expenses',source_document_id:{$in:monthlySources}})
  ]);
  if(bills.some(b=>b.supplier_id===t.supplierId&&b.recurring_period<=last&&(b.recurring_prepaid?
    shiftMonth(b.recurring_period,b.recurring_prepaid_terms.months)>t.startMonth:b.recurring_period>=t.startMonth))){
    throw conflict('A recurring bill or prepaid contract already covers part of this service period. Review it before recording another payment.');
  }
  for(const journal of priorJournals){
    const bill=bills.find(b=>b.id===journal.source_document_id);
    if(!bill||bill.supplier_id===t.supplierId||bill.journal_id!==journal.id||!await verifiedRecurringBill(stores,bill)){
      throw conflict('A recurring journal already covers part of this service period. Reconcile its bill and supplier before recording another payment.');
    }
  }
  const ref=normalizedRef(t.reference);
  if(supplierBills.some(b=>!['cancelled','void'].includes(b.status)&&[b.supplier_invoice_reference,b.bill_number].some(value=>normalizedRef(value)===ref))){
    throw conflict('This supplier bill reference already exists. Review the recorded bill before creating prepaid coverage.');
  }
  const duplicate=()=>conflict('This supplier or treasury already has a payment with this reference. Review the existing transaction to avoid paying twice.');
  if(payments.some(p=>!['cancelled','rejected','void'].includes(p.status)&&normalizedRef(p.reference)===ref))throw duplicate();
  for(const tx of transactions.filter(tx=>normalizedRef(tx.reference)===ref)){
    const linked=tx.source==='supplier_payment'&&tx.source_document_id?await stores.Payment.get(tx.source_document_id):null;
    if(!linked||linked.party_type!=='supplier'||!linked.party_id||linked.party_id===t.supplierId||
        linked.status!=='posted'||!tx.journal_id||linked.journal_id!==tx.journal_id)throw duplicate();
  }
}

// A historical payment must also have been affordable on its effective date.
async function assertHistoricalFunds(stores,treasury,date,total,today){
  if(date===today)return;
  const [journals,lines]=await Promise.all([readRecords(stores.JournalEntry,{status:{$in:['posted','reversed']}}),
    readRecords(stores.JournalLine,{account_id:treasury.gl_account_id})]);
  const dates=new Map(journals.map(j=>[j.id,j.entry_date])),daily=new Map();
  for(const line of lines){
    const entryDate=dates.get(line.journal_id);
    if(!entryDate)continue;
    daily.set(entryDate,(daily.get(entryDate)||0)+journalCents(line.debit)-journalCents(line.credit));
  }
  if(!daily.has(date))daily.set(date,0);
  let balance=0;
  for(const day of [...daily.keys()].sort()){
    balance+=daily.get(day);
    if(day>=date&&balance<journalCents(total))throw Error('The treasury ledger does not support this payment on its historical date. Review the prior entries.');
  }
}

async function fund(stores,context,body,today){
  const requested=normalizeRequest(body,today);
  const eventId='REP-PRE-'+digest([context.user.id,body.requestKey]),requestHash=termHash(requested),previous=await stores.AuditLog.get(eventId);
  if(previous){
    if(previous.action!=='fund_recurring_prepayment'||previous.recurring_request_hash!==requestHash)throw conflict('This save reference already belongs to another prepaid expense.');
    return {bill:await stores.Bill.get(previous.entity_id),payment:await stores.Payment.get(previous.recurring_payment_id),reused:true};
  }
  const account=await stores.Account.get(requested.accountId),supplier=await stores.Supplier.get(requested.supplierId);
  if(!ordinaryExpense(account))throw Error('Choose an active expense account for monthly service. Salary costs are managed in Payroll.');
  if(!supplier||supplier.is_active===false||supplier.supplier_removed_at)throw Error('Choose an active supplier for prepaid coverage.');
  await assertAvailableCoverage(stores,requested);
  await requireRecurringOpenPeriod(stores,requested.paymentDate);
  const payable=await payableAccount(stores,requested.payableAccountId);
  const treasury=await paymentTreasury(stores,requested.treasuryAccountId,requested.total);
  await assertHistoricalFunds(stores,treasury,requested.paymentDate,requested.total,today);
  const asset=await resolvePrepaidAsset(stores,requested.prepaidAccountId);
  const t={...requested,prepaidAccountId:asset.id},billId=recurringPrepaidBillId(account.id,supplier.id,t.startMonth);
  if(await stores.Bill.get(billId)||(await readRecords(stores.JournalEntry,{source_document_id:billId})).length)throw conflict('A prepaid document already exists for this coverage. Review it before recording another payment.');
  const svc={entities:stores},user=context.user;
  let bill=await stores.Bill.create({id:billId,bill_number:'PRE-'+t.startMonth+'-'+digest([account.id,supplier.id]).slice(0,10).toUpperCase(),
    supplier_id:supplier.id,supplier_name:supplier.name,bill_date:t.paymentDate,due_date:t.paymentDate,total:t.total,subtotal:t.total,tax_total:0,
    amount_paid:0,balance:t.total,status:'open',accounting_source:'recurring_expense',recurring_account_id:account.id,
    recurring_account_name:account.name,recurring_account_number:account.account_number,recurring_period:t.startMonth,recurring_prepaid:true,
    recurring_prepaid_terms:t,recurring_prepaid_recognitions:{},recurring_prepaid_complete:false,recurring_authorization_id:eventId,
    payable_account_id:payable.id,payable_account_name:payable.name,notes:account.name+' / '+t.reference,created_by:user.id});
  const {journal}=await postJournal(svc,{entryDate:t.paymentDate,description:'Prepaid '+account.name+' / '+t.reference,sourceModule:'recurring_expenses',
    sourceDocumentType:'Bill',sourceDocumentId:bill.id,userId:user.id,lines:[
      {account_id:asset.id,debit:t.total,credit:0},{account_id:payable.id,debit:0,credit:t.total,party_type:'supplier',party_id:supplier.id}
    ]});
  bill=await stores.Bill.update(bill.id,{journal_id:journal.id});
  const paymentRequest=await requestOpeningBillPayment(svc,user,bill,{amount:t.total,reference:t.reference},treasury,t.paymentDate,eventId,user.full_name||user.id);
  let payment=await stores.Payment.update(paymentRequest.payment.id,{status:'approved',approved_by:user.id,approved_at:new Date().toISOString()});
  await audit(svc,{action:'approve_cash_disbursement',module:'accounting',entityType:'Payment',entityId:payment.id,userId:user.id,description:'Approved prepaid coverage '+bill.bill_number});
  const released=await releaseOpeningBillPayment(svc,user,payment,{},treasury,t.paymentDate,eventId);
  payment=released.payment;
  bill=await stores.Bill.update(bill.id,{recurring_prepaid_payment_id:payment.id,recurring_prepaid_payment_journal_id:payment.journal_id,recurring_prepaid_transaction_id:released.transaction.id});
  await stores.AuditLog.create({id:eventId,action:'fund_recurring_prepayment',module:'accounting',entity_type:'Bill',entity_id:bill.id,user_id:user.id,audit_source:'server_verified',
    description:'Paid '+bill.bill_number+' and authorized '+t.months+' monthly service charges',recurring_terms_hash:termHash(t),recurring_request_hash:requestHash,
    recurring_payment_id:payment.id,recurring_funding_journal_id:journal.id,recurring_payment_journal_id:payment.journal_id,recurring_treasury_account_id:treasury.id,
    recurring_cash_account_id:treasury.gl_account_id,recurring_transaction_id:released.transaction.id});
  return {bill,payment,reused:false};
}

function oneSidedLine(lines,id,debit,credit,partyId){
  return lines.some(l=>l.account_id===id&&journalCents(l.debit)===journalCents(debit)&&journalCents(l.credit)===journalCents(credit)&&
    (!partyId||l.party_type==='supplier'&&l.party_id===partyId));
}
async function paidApproval(stores,bill){
  const t=bill.recurring_prepaid_terms;
  if(!bill.recurring_authorization_id||!bill.recurring_prepaid_payment_id||!bill.recurring_prepaid_transaction_id||bill.status!=='paid'||
      Number(bill.balance)!==0||Number(bill.amount_paid)!==t.total||!await verifiedRecurringBill(stores,bill))throw evidenceError();
  const [approval,payment,tx,paymentJournal,paymentLines,allocations]=await Promise.all([
    stores.AuditLog.get(bill.recurring_authorization_id),stores.Payment.get(bill.recurring_prepaid_payment_id),
    stores.TreasuryTransaction.get(bill.recurring_prepaid_transaction_id),stores.JournalEntry.get(bill.recurring_prepaid_payment_journal_id),
    readRecords(stores.JournalLine,{journal_id:bill.recurring_prepaid_payment_journal_id}),
    readRecords(stores.PaymentAllocation,{payment_id:bill.recurring_prepaid_payment_id})
  ]);
  if(!approval?.user_id||approval.action!=='fund_recurring_prepayment'||approval.entity_type!=='Bill'||approval.entity_id!==bill.id||
      approval.audit_source!=='server_verified'||approval.recurring_terms_hash!==termHash(t)||approval.recurring_funding_journal_id!==bill.journal_id||
      approval.recurring_payment_id!==payment?.id||approval.recurring_transaction_id!==tx?.id||approval.recurring_payment_journal_id!==paymentJournal?.id||
      approval.recurring_treasury_account_id!==t.treasuryAccountId||payment?.status!=='posted'||payment.approved_by!==approval.user_id||
      payment.bill_id!==bill.id||payment.party_id!==t.supplierId||payment.treasury_account_id!==t.treasuryAccountId||
      payment.reference!==t.reference||payment.payment_date!==t.paymentDate||Number(payment.amount)!==t.total||
      payment.journal_id!==paymentJournal?.id||tx?.journal_id!==paymentJournal?.id||tx.source_document_id!==payment.id||
      tx.source!=='supplier_payment'||tx.treasury_account_id!==t.treasuryAccountId||tx.transaction_type!=='expense'||tx.transaction_date!==t.paymentDate||
      Number(tx.amount)!==t.total||paymentJournal?.status!=='posted'||paymentJournal.source_module!=='cashier'||
      paymentJournal.source_document_type!=='TreasuryTransaction'||paymentJournal.source_document_id!==tx.id||paymentJournal.entry_date!==t.paymentDate||
      Number(paymentJournal.total_debit)!==t.total||Number(paymentJournal.total_credit)!==t.total||paymentLines.length!==2||
      !oneSidedLine(paymentLines,t.payableAccountId,t.total,0,t.supplierId)||!oneSidedLine(paymentLines,approval.recurring_cash_account_id,0,t.total)||
      allocations.length!==1||allocations[0].document_type!=='bill'||allocations[0].document_id!==bill.id||allocations[0].party_id!==t.supplierId||
      Number(allocations[0].amount)!==t.total)throw evidenceError();
  return approval;
}

async function releaseMonth(stores,input,today,actorId){
  const month=String(input.period||'');monthIndex(month);
  const selected=input.billId?await stores.Bill.get(input.billId):null;
  if(input.billId&&(!selected?.recurring_prepaid||input.accountId&&input.accountId!==selected.recurring_account_id)){
    throw conflict('The selected prepaid bill changed. Refresh before recognizing service.');
  }
  const accountId=selected?.recurring_account_id||input.accountId;
  if(!accountId)throw Error('Choose a prepaid bill for this service month.');
  const bills=await readRecords(stores.Bill,{accounting_source:'recurring_expense',recurring_account_id:accountId,...(selected?{supplier_id:selected.supplier_id}:{})});
  const row=prepaidOccurrence(bills,accountId,month,today,{billId:input.billId});
  if(!row||row.token!==input.token)throw conflict('The prepaid schedule changed. Refresh before recognizing service.');
  if(row.due_date>today)throw Error('Recognize prepaid coverage after its service month has ended.');
  const bill=bills.find(b=>b.id===row.bill_id),t=bill.recurring_prepaid_terms;
  const approval=await paidApproval(stores,bill);
  const previous=await readRecords(stores.JournalEntry,{source_module:'recurring_expenses',source_document_type:'PrepaidServiceMonth',source_document_id:row.id});
  if(previous.length||row.recognition_journal_id){
    const saved=previous[0];
    if(previous.length!==1||saved.id!==row.recognition_journal_id||saved.status!=='posted'||saved.entry_date!==row.due_date||
        Number(saved.total_debit)!==row.amount||Number(saved.total_credit)!==row.amount)throw Error('Reconcile the existing prepaid service journal before retrying.');
    const lines=await readRecords(stores.JournalLine,{journal_id:saved.id});
    if(lines.length!==2||!oneSidedLine(lines,t.accountId,row.amount,0)||!oneSidedLine(lines,t.prepaidAccountId,0,row.amount))throw Error('Reconcile the accounts and amount on the prepaid service journal.');
    return {journal:saved,amount:row.amount,reused:true};
  }
  if(bills.some(b=>!b.recurring_prepaid&&b.supplier_id===t.supplierId&&b.recurring_period===month))throw conflict('A monthly bill already exists for this prepaid supplier and service month.');
  await requireRecurringOpenPeriod(stores,row.due_date);
  const account=await stores.Account.get(t.accountId),asset=await resolvePrepaidAsset(stores,t.prepaidAccountId);
  if(!ordinaryExpense(account))throw Error('Reactivate the authorized expense account before recognizing prepaid service.');
  const actor=actorId||approval.user_id,description=account.name+' / '+month+' / '+bill.bill_number;
  const {journal}=await postJournal({entities:stores},{entryDate:row.due_date,description,sourceModule:'recurring_expenses',sourceDocumentType:'PrepaidServiceMonth',
    sourceDocumentId:row.id,userId:actor,lines:[{account_id:account.id,debit:row.amount,credit:0},{account_id:asset.id,debit:0,credit:row.amount}]});
  const recognized={...bill.recurring_prepaid_recognitions,[month]:journal.id};
  await stores.Bill.update(bill.id,{recurring_prepaid_recognitions:recognized,recurring_prepaid_complete:Object.keys(recognized).length===t.months});
  await stores.AuditLog.create({action:'recognize_prepaid_service',module:'accounting',entity_type:'Bill',entity_id:bill.id,user_id:actor,audit_source:'server_verified',
    description,recurring_service_period:month,recurring_service_journal_id:journal.id,recurring_authorization_id:approval.id,
    recurring_service_execution:actorId?'manual':'scheduled'});
  return {journal,amount:row.amount,reused:false};
}

// The scheduler has no user login. It may only release an installment whose
// original funding and explicit standing authorization still reconcile.
export function recognizeApprovedPrepaidMonth(stores,input,{today=businessDate()}={}){
  return releaseMonth(stores,input,today,null);
}
export function recognizePrepaidMonth(stores,context,input,{today=businessDate()}={}){
  manage(context);
  return releaseMonth(stores,input,today,context.user.id);
}
export function recordPrepayment(stores,context,body,{today=businessDate()}={}){
  manage(context);
  if(body.action==='prepay')return fund(stores,context,body,today);
  if(body.action==='recognizePrepaid')return releaseMonth(stores,body,today,context.user.id);
  throw Error('Choose a prepaid coverage action.');
}
