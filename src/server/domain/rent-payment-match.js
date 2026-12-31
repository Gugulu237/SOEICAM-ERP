import {createHash} from 'node:crypto';
import {businessDate} from '../../lib/business-date.js';
import {isManualJournal} from '../../lib/journal-reversal.js';
import {recurringExpenseAccount} from '../../lib/recurring-expense-schedule.js';
import {readRecords,rowsByIds} from './commercial-workspace.js';
import {postJournal} from './field-ops.js';
import {journalCents,journalDate} from './journal-validation.js';
import {refreshSupplierBalance} from './opening-payments.js';
import {verifiedRecurringBill} from './recurring-bill-evidence.js';
import {payableAccount,requireRecurringExpenseAccess,requireRecurringOpenPeriod} from './recurring-expenses.js';
import {supplierPaymentSource,verifiedJournal} from './supplier-payables.js';

const conflict=message=>Object.assign(Error(message),{status:409});
const digest=value=>createHash('sha256').update(JSON.stringify(value,(_key,data)=>
  data && typeof data==='object' && !Array.isArray(data)
    ? Object.fromEntries(Object.keys(data).sort().map(key=>[key,data[key]])) : data)).digest('hex');
const activeExpense=account=>recurringExpenseAccount(account) && account.is_active!==false && (!account.currency || account.currency==='XAF');
const rentExpense=account=>activeExpense(account) && (['6300','8100'].includes(account.account_number) || /\b(rent|loyer|loyers|location immobilière)\b/i.test(account.name||''));
const markerId=id=>'RENT-MATCH-'+digest(id);
const paymentConflict=()=>conflict('Reconcile existing payments or allocations on the selected rent bills first.');

function selection(body){
  const journalNumber=typeof body.journalNumber==='string'?body.journalNumber.trim():'';
  if(!journalNumber || journalNumber.length>100)throw Error('Enter the original rent payment journal number.');
  if(!Array.isArray(body.billIds) || !body.billIds.length || body.billIds.length>100 ||
    body.billIds.some(id=>typeof id!=='string' || !id || id.length>150) || new Set(body.billIds).size!==body.billIds.length)
    throw Error('Select the unpaid rent bills covered by the payment.');
  const fee=journalCents(body.feeAmount),feeAccountId=body.feeAccountId||'';
  if(typeof feeAccountId!=='string' || !!fee!==!!feeAccountId)throw Error('Choose a separate expense account for the stated transfer fee.');
  return {journalNumber,billIds:[...body.billIds].sort(),feeAmount:fee/100,feeAccountId};
}

async function checkBillPayments(s,bills,date){
  const ids=bills.map(b=>b.id);
  const [direct,allocations]=await Promise.all([rowsByIds(s.Payment,'bill_id',ids),
    rowsByIds(s.PaymentAllocation,'document_id',ids,{document_type:'bill'})]);
  const payments=await rowsByIds(s.Payment,'id',allocations.map(a=>a.payment_id));
  const evidence=[];
  for(const bill of bills){
    const applied=allocations.filter(a=>a.document_id===bill.id);
    const linked=direct.filter(p=>p.bill_id===bill.id && !['cancelled','rejected'].includes(p.status));
    if(linked.some(p=>p.status!=='posted' || !applied.some(a=>a.payment_id===p.id)) ||
      new Set(applied.map(a=>a.payment_id)).size!==applied.length)throw paymentConflict();
    let prior=0;
    for(const allocation of applied){
      const payment=payments.find(p=>p.id===allocation.payment_id);
      if(payment?.status!=='posted' || payment.bill_id!==bill.id || payment.party_id!==bill.supplier_id ||
        !journalCents(allocation.amount) || journalCents(payment.amount)!==journalCents(allocation.amount) ||
        journalDate(allocation.allocation_date)>date ||
        allocation.party_type!=='supplier' || allocation.party_id!==bill.supplier_id)throw paymentConflict();
      const paid=await supplierPaymentSource(s,payment);
      if(paid.account?.id!==bill.payable_account_id || paid.journal.entry_date!==allocation.allocation_date)throw paymentConflict();
      evidence.push(paid.journal);
      prior+=journalCents(allocation.amount);
    }
    if(prior!==journalCents(bill.amount_paid) || prior+journalCents(bill.balance)!==journalCents(bill.total))throw paymentConflict();
  }
  return {direct,allocations,payments,evidence};
}

async function prepare(s,source,selected){
  if(!isManualJournal(source) || source.status!=='posted' || source.reversal_of || source.reversed_by_journal ||
    source.corrected_by_journal || source.payroll_matched_run_id || source.rent_matched_journal_id)
    throw conflict('Choose an original posted rent payment journal that has not already been matched or reversed.');
  const date=journalDate(source.entry_date);
  if(date>businessDate())throw Error('The original rent payment is dated in the future.');
  const [periods,sourceEvidence,bills,reversals,linkedPayments,priorMatches]=await Promise.all([
    requireRecurringOpenPeriod(s,date),verifiedJournal(s,source.id),rowsByIds(s.Bill,'id',selected.billIds),
    readRecords(s.JournalEntry,{reversal_of:source.id}),readRecords(s.Payment,{journal_id:source.id}),
    readRecords(s.JournalEntry,{source_document_type:'RentPaymentMatch',source_document_id:source.id})]);
  if(reversals.length || linkedPayments.length || priorMatches.length)throw conflict('The payment journal already has a linked payment, match or reversal.');
  const accruable=b=>['open','partially_paid','overdue'].includes(b.status) && b.accounting_source==='recurring_expense' &&
    !b.recurring_prepaid && !b.rent_matched_journal_id && !b.historical_settlement_id && journalCents(b.balance)>0 &&
    journalDate(b.bill_date)<=date && b.bill_date.slice(0,7)===b.recurring_period;
  if(bills.length!==selected.billIds.length || !bills.every(accruable) ||
    new Set(bills.map(b=>b.supplier_id)).size!==1 || new Set(bills.map(b=>b.recurring_account_id)).size!==1 ||
    new Set(bills.map(b=>b.recurring_period)).size!==bills.length)
    throw Error('Select unpaid service-month rent bills for one landlord and one rent account, dated on or before the payment.');
  const [first]=bills;
  const [rent,supplier,fee,billPayments,billEvidence,payables]=await Promise.all([
    s.Account.get(first.recurring_account_id),s.Supplier.get(first.supplier_id),selected.feeAccountId?s.Account.get(selected.feeAccountId):null,
    checkBillPayments(s,bills,date),
    Promise.all(bills.map(async bill=>{
      if(!await verifiedRecurringBill(s,bill))throw Error('Reconcile the recorded supplier payable before requesting payment.');
      return verifiedJournal(s,bill.journal_id);
    })),
    Promise.all([...new Set(bills.map(b=>b.payable_account_id))].sort().map(id=>payableAccount(s,id)))]);
  if(!rentExpense(rent) || !supplier || supplier.supplier_removed_at)throw Error('Select an active rent account and a recorded landlord.');
  const debit=sourceEvidence.lines.find(l=>l.account_id===rent.id && journalCents(l.debit)>0);
  const cash=sourceEvidence.lines.find(l=>journalCents(l.credit)>0);
  if(sourceEvidence.lines.length!==2 || !debit || !cash || cash.account_id===rent.id ||
    sourceEvidence.lines.some(l=>l.opening_party_allocations?.length || (l.party_id || l.party_type) && (l.party_type!=='supplier' || l.party_id!==supplier.id)))
    throw Error('The original journal must debit the selected rent account and credit cash or bank.');
  const [treasuries,cashAccount,feeTreasuries]=await Promise.all([readRecords(s.TreasuryAccount,{gl_account_id:cash.account_id}),
    s.Account.get(cash.account_id),fee?readRecords(s.TreasuryAccount,{gl_account_id:fee.id}):[]]);
  if(treasuries.length!==1 || cashAccount?.account_type!=='asset' || cashAccount.normal_balance!=='debit' ||
    cashAccount.currency && cashAccount.currency!=='XAF')throw Error('The original journal must debit the selected rent account and credit cash or bank.');
  if(selected.feeAmount && (!activeExpense(fee) || fee.id===rent.id || feeTreasuries.length))
    throw Error('Choose a separate expense account for the stated transfer fee.');
  const cents=bills.reduce((sum,b)=>sum+journalCents(b.balance),0),total=journalCents(debit.debit);
  if(!Number.isSafeInteger(cents) || cents+journalCents(selected.feeAmount)!==total || journalCents(cash.credit)!==total)
    throw Error('The selected unpaid rent and transfer fee must equal the original cash payment.');
  const treasury=treasuries[0],serviceMonths=bills.map(b=>b.recurring_period).sort();
  const reviewToken=digest({policy:'rent-match-v1',selected,sourceEvidence,bills,billEvidence,billPayments,periods,
    supplier,rent,fee,payables,treasuryId:treasury.id,cashAccountId:cashAccount.id});
  const preview={supplierName:supplier.name,journalNumber:source.journal_number,paymentDate:date,serviceMonths,amount:cents/100,
    feeAmount:selected.feeAmount,total:total/100,reviewToken};
  return {preview,bills,supplier,rent,fee,treasury};
}

export async function rentPaymentMatch(s,context,body){
  requireRecurringExpenseAccess(context,true);
  const selected=selection(body),commit=body.action==='matchRentPayment';
  const matches=await readRecords(s.JournalEntry,{journal_number:selected.journalNumber});
  if(matches.length!==1)throw Error('Enter a unique, existing rent payment journal number.');
  const source=matches[0],eventId=markerId(source.id),event=await s.AuditLog.get(eventId);
  if(commit && !/^[0-9a-f]{64}$/.test(body.reviewToken||''))throw Error('Review the rent payment match before confirming.');
  if(event){
    if(commit && event.audit_source==='server_verified' && event.action==='match_rent_payment' &&
      event.selected_hash===digest(selected) && event.rent_match_result?.reviewToken===body.reviewToken &&
      source.rent_matched_journal_id===event.rent_match_result.adjustmentJournalId)return {...event.rent_match_result,reused:true};
    throw conflict('This rent payment has already been matched. Review its original settlement.');
  }
  const {preview,bills,supplier,rent,fee,treasury}=await prepare(s,source,selected);
  if(!commit)return preview;
  if(preview.reviewToken!==body.reviewToken)throw conflict('Rent bills or payment evidence changed. Review the match again.');
  const description='Rent settlement '+preview.journalNumber+' / '+supplier.name;
  const lines=bills.map(b=>({account_id:b.payable_account_id,debit:Number(b.balance),credit:0,
    party_type:'supplier',party_id:supplier.id,description:description+' / '+b.recurring_period}));
  if(fee)lines.push({account_id:fee.id,debit:preview.feeAmount,credit:0,description:'Transfer fee / '+preview.journalNumber});
  lines.push({account_id:rent.id,debit:0,credit:preview.total});
  const {journal,reused}=await postJournal({entities:s},{entryDate:preview.paymentDate,description,
    sourceModule:'recurring_expenses',sourceDocumentType:'RentPaymentMatch',sourceDocumentId:source.id,userId:context.user.id,lines});
  if(reused)throw conflict('This rent payment has already been matched. Review its original settlement.');
  const mark={rent_matched_journal_id:journal.id,rent_payment_source_journal_id:source.id};
  const payment=await s.Payment.create({...mark,payment_number:'RENT-'+source.journal_number,payment_type:'supplier_payment',
    party_type:'supplier',party_id:supplier.id,party_name:supplier.name,bill_ids:selected.billIds,
    ...(bills.length===1?{bill_id:bills[0].id,bill_number:bills[0].bill_number}:{}),payment_date:preview.paymentDate,
    amount:preview.amount,status:'posted',payment_method:treasury.account_type==='bank'?'bank_transfer':treasury.account_type==='mobile_money'?'mobile_money':'cash',
    account_id:treasury.gl_account_id,treasury_account_id:treasury.id,treasury_account_name:treasury.name,
    reference:source.journal_number,journal_id:journal.id,recurring_bill_payment:true,prepared_by:context.user.id});
  for(const bill of bills){
    await s.PaymentAllocation.create({...mark,payment_id:payment.id,payment_number:payment.payment_number,document_type:'bill',
      document_id:bill.id,document_number:bill.bill_number,party_type:'supplier',party_id:supplier.id,party_name:supplier.name,
      amount:Number(bill.balance),allocation_date:preview.paymentDate,journal_id:journal.id});
    await s.Bill.update(bill.id,{...mark,amount_paid:Number(bill.total),balance:0,status:'paid'});
  }
  await refreshSupplierBalance(s,supplier.id,bills[0].payable_account_id);
  await s.JournalEntry.update(source.id,{rent_matched_journal_id:journal.id,rent_matched_payment_id:payment.id});
  const result={...preview,adjustmentJournalNumber:journal.journal_number,adjustmentJournalId:journal.id,paymentId:payment.id};
  await s.AuditLog.create({id:eventId,action:'match_rent_payment',module:'accounting',entity_type:'JournalEntry',entity_id:source.id,
    user_id:context.user.id,audit_source:'server_verified',description,selected_hash:digest(selected),rent_match_result:result,
    source_journal:source,bills_before:bills,fee_account_id:selected.feeAccountId,settlement_lines:lines});
  return result;
}
