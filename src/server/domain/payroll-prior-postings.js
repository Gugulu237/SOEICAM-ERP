import {readRecords,rowsByIds} from './commercial-workspace.js';
import {journalCents,ledgerStatuses} from './journal-validation.js';
import {monthEnd} from '../../lib/asset-schedule.js';
import {isPayrollSalaryExpense} from '../../lib/payroll-values.js';

// Salary settlement and employee advances have no wage expense lines. Other
// posted wage debits and credits are considered in their actual service month.
export async function priorSalaryPostings(stores, accounts, month) {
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
  return total > 0 ? {amount:total / 100, account_count:accountIds.size, journal_count:journals.length, journal_numbers:journals.map(j=>j.number), journals} : null;
}
