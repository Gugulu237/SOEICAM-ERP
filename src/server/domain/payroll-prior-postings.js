import {createHash} from 'node:crypto';
import {isManualJournal} from '../../lib/journal-reversal.js';
import {readRecords,rowsByIds} from './commercial-workspace.js';
import {journalCents,ledgerStatuses,checkedJournalLines} from './journal-validation.js';
import {monthEnd} from '../../lib/asset-schedule.js';
import {isPayrollSalaryExpense} from '../../lib/payroll-values.js';

// A compound cash journal can include other expenses. Only its wage debit
// lines are eligible, and all credits must lead to actual treasury accounts.
function paidWageSources(journal,lines,wageIds,cashIds){
  if(!isManualJournal(journal)||journal.status!=='posted'||journal.reversed_by_journal||journal.reversal_of||
      journal.payroll_matched_run_id||lines.some(l=>l.status && l.status!=='posted'))return null;
  let checked;
  try{checked=checkedJournalLines(lines);}catch{return null;}
  if(journalCents(checked.debit)!==journalCents(journal.total_debit)||journalCents(checked.credit)!==journalCents(journal.total_credit))return null;
  const credits=checked.lines.filter(l=>l.credit>0);
  if(credits.some(l=>!cashIds.has(l.account_id)))return null;
  const wages=checked.lines.filter(l=>wageIds.has(l.account_id));
  if(!wages.length||wages.some(l=>!l.id||l.debit<=0||l.party_id && l.party_type!=='employee'))return null;
  const creditText=[...new Set(credits.map(l=>l.description).filter(Boolean))].sort();
  return wages.map(l=>({
    journal_id:journal.id,journal_number:journal.journal_number||journal.id,date:journal.entry_date,
    line_id:l.id,account_id:l.account_id,employee_id:l.party_id||'',amount:l.debit,
    description:[...new Set([journal.description,l.description,...creditText].filter(Boolean))].join(' · '),
  }));
}

export function verifySalaryMatches(prior,body,lines,date){
  const matches=body.priorSalaryMatches??[],byEmployee=new Map();
  if(!prior && Array.isArray(matches) && !matches.length && !body.priorSalaryToken)return byEmployee;
  if(!prior?.matchable || body.priorSalaryToken!==prior.token || !Array.isArray(matches) || !matches.length || matches.length>300){
    throw Object.assign(Error('Salary expenses are already posted for this payroll month. Reconcile the listed journals before approving payroll.'),{status:409});
  }
  const sources=new Map(prior.sources.map(source=>[source.line_id,source]));
  const employees=new Map(lines.map(l=>[l.employee_id,l]));
  const allocated=new Map();
  for(const match of matches){
    const source=sources.get(match?.sourceLineId),employee=employees.get(match?.employeeId);
    if(!source||!employee||source.employee_id && source.employee_id!==employee.employee_id)throw Error('Choose the payroll employee for each original salary payment.');
    if(source.date>date)throw Error('Choose an accrual date on or after all matched salary payments.');
    const cents=journalCents(match.amount);
    const items=byEmployee.get(employee.employee_id)||[];
    if(!cents || items.some(item=>item.source_line_id===source.line_id))throw Error('Enter one positive amount per employee for each salary source.');
    items.push({journal_id:source.journal_id,journal_number:source.journal_number,source_line_id:source.line_id,
      account_id:source.account_id,date:source.date,amount:cents/100});
    byEmployee.set(employee.employee_id,items);
    allocated.set(source.line_id,(allocated.get(source.line_id)||0)+cents);
  }
  if(prior.sources.some(source=>allocated.get(source.line_id)!==journalCents(source.amount)))throw Error('Allocate each original salary payment in full.');
  for(const [id,items] of byEmployee){
    if(items.reduce((n,item)=>n+journalCents(item.amount),0)>journalCents(employees.get(id).net_pay))throw Error('Matched salary payments exceed an employee’s approved net salary.');
  }
  return byEmployee;
}

// Salary settlement and employee advances have no wage expense lines. Other
// posted wage debits and credits are considered in their actual service month.
export async function priorSalaryPostings(stores, accounts, month, treasury) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const wages = accounts.filter(isPayrollSalaryExpense);
  if (!wages.length) return null;
  const headers = (await readRecords(stores.JournalEntry, {
    entry_date:{$gte:month+'-01', $lte:monthEnd(month)}, status:{$in:ledgerStatuses},
  })).filter(journal => journal.source_document_type !== 'PayrollRun');
  const byId = new Map(headers.map(journal => [journal.id,journal]));
  const lines = await rowsByIds(stores.JournalLine, 'journal_id', [...byId.keys()], {account_id:{$in:wages.map(a=>a.id)}});
  const groups = new Map();
  for (const line of lines) {
    if (line.status && !ledgerStatuses.includes(line.status)) continue;
    const journal = byId.get(line.journal_id);
    const id = journal.reversal_of || journal.id;
    const group = groups.get(id) || {byAccount:new Map(), journals:new Map()};
    const net = journalCents(line.debit) - journalCents(line.credit);
    group.byAccount.set(line.account_id, (group.byAccount.get(line.account_id) || 0) + net);
    group.journals.set(journal.id,journal.journal_number || journal.id);
    groups.set(id,group);
  }
  let total = 0;
  const accountIds = new Set(), journals = [];
  for (const group of groups.values()) {
    const balances = [...group.byAccount].filter(([,net]) => net !== 0);
    if (!balances.length) continue;
    for (const [id,net] of balances) {
      total += net;
      if (!Number.isSafeInteger(total)) throw Error('The salary expense total exceeds the supported precision.');
      accountIds.add(id);
    }
    for (const [id,number] of group.journals) journals.push({id,number});
  }
  journals.sort((a,b)=>a.number.localeCompare(b.number) || a.id.localeCompare(b.id));
  if (total <= 0) return null;
  const summary={amount:total/100,account_count:accountIds.size,journal_count:journals.length,journal_numbers:journals.map(j=>j.number),journals};
  const accountMap=new Map(accounts.map(a=>[a.id,a]));
  const cashIds=new Set(treasury.filter(t=>['cash','bank','mobile_money','petty_cash'].includes(t.account_type)).map(t=>t.gl_account_id)
    .filter(id=>accountMap.get(id)?.account_type==='asset' && accountMap.get(id)?.normal_balance==='debit'));
  const journalLines=await rowsByIds(stores.JournalLine,'journal_id',journals.map(j=>j.id));
  const linesByJournal=Map.groupBy(journalLines,l=>l.journal_id);
  const sources=[];
  for(const {id} of journals){
    const header=byId.get(id);
    const eligible=paidWageSources(header,linesByJournal.get(id)||[],accountIds,cashIds);
    if(!eligible)return {...summary,matchable:false,sources:[]};
    sources.push(...eligible);
  }
  sources.sort((a,b)=>a.line_id.localeCompare(b.line_id));
  const token=createHash('sha256').update(JSON.stringify([month,sources])).digest('hex');
  return {...summary,matchable:true,sources,token};
}
