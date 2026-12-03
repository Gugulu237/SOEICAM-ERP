import {createHash} from 'node:crypto';
import {readRecords} from './commercial-workspace.js';
import {journalCents} from './journal-validation.js';

export const recurringBillId=(accountId,month)=>'RE-'+createHash('sha256').update(accountId+':'+month).digest('hex').slice(0,40);
export const recurringPrepaidBillId=(accountId,supplierId,startMonth)=>'RE-PRE-'+createHash('sha256').update(JSON.stringify([accountId,supplierId,startMonth])).digest('hex').slice(0,40);

export async function verifiedRecurringBill(stores,bill){
  if(!bill||bill.accounting_source!=='recurring_expense'||!bill.journal_id)return false;
  const terms=bill.recurring_prepaid===true?bill.recurring_prepaid_terms:null;
  const expected=bill.recurring_prepaid===true?recurringPrepaidBillId(bill.recurring_account_id,bill.supplier_id,bill.recurring_period):recurringBillId(bill.recurring_account_id,bill.recurring_period);
  if(bill.id!==expected)return false;
  if(bill.recurring_prepaid===true&&(!terms||terms.accountId!==bill.recurring_account_id||terms.startMonth!==bill.recurring_period||terms.supplierId!==bill.supplier_id||terms.payableAccountId!==bill.payable_account_id||terms.paymentDate!==bill.bill_date||terms.total!==Number(bill.total)||!terms.prepaidAccountId||terms.prepaidAccountId===terms.accountId||terms.prepaidAccountId===terms.payableAccountId))return false;
  const [journal,lines]=await Promise.all([stores.JournalEntry.get(bill.journal_id),readRecords(stores.JournalLine,{journal_id:bill.journal_id})]);
  if(journal?.status!=='posted'||journal.source_module!=='recurring_expenses'||journal.source_document_type!=='Bill'||journal.source_document_id!==bill.id||lines.length!==2)return false;
  const amount=journalCents(bill.total),expense=lines.find(l=>l.account_id===(terms?terms.prepaidAccountId:bill.recurring_account_id)),payable=lines.find(l=>l.account_id===bill.payable_account_id);
  return amount>0&&journal.entry_date===bill.bill_date&&journalCents(journal.total_debit)===amount&&journalCents(journal.total_credit)===amount&&!!expense&&!!payable&&journalCents(expense.debit)===amount&&journalCents(expense.credit||0)===0&&journalCents(payable.credit)===amount&&journalCents(payable.debit||0)===0&&payable.party_type==='supplier'&&payable.party_id===bill.supplier_id;
}
