import {readRecords} from './commercial-workspace.js';
import {verifiedPayrollAdvance} from './payroll-advances.js';
import {payrollMoney} from '../../lib/payroll-values.js';

const kinds = ['salary_advance', 'employee_overdraft'];
const cents = value => Math.round(payrollMoney(value) * 100);
const reconcile = () => Error('Reconcile the employee advance and its payroll allocations before recovering it.');

export async function payrollAdvances(stores) {
  return readRecords(stores.Payment, {payment_type:'salary_payment', payroll_advance_kind:{$in:kinds}, status:{$in:['approved','posted']}});
}

export function advanceBalance(payment) {
  if (payment.status !== 'posted') return 0;
  const allocations = payment.payroll_advance_recoveries ?? [];
  if (!Array.isArray(allocations)) throw reconcile();
  let remaining = cents(payment.amount);
  const lines = new Set();
  for (const item of allocations) {
    if (!item || !item.run_id || !item.line_id || !item.journal_id || lines.has(item.line_id) || cents(item.amount) <= 0) throw reconcile();
    lines.add(item.line_id);
    remaining -= cents(item.amount);
  }
  if (remaining < 0 || (payment.payroll_advance_outstanding != null && remaining !== cents(payment.payroll_advance_outstanding)) ||
      (payment.payroll_advance_recovered != null && cents(payment.amount) - remaining !== cents(payment.payroll_advance_recovered))) throw reconcile();
  return remaining / 100;
}

export function eligibleAdvances(payments, employeeId, date) {
  return payments.filter(row => row.status === 'posted' && row.party_id === employeeId && row.party_type === 'employee' &&
    row.payment_date && row.payment_date <= date && advanceBalance(row) > 0)
    .sort((a,b) => a.payment_date.localeCompare(b.payment_date) || a.id.localeCompare(b.id));
}

export async function allocateAdvances(stores, payments, line, date) {
  let needed = cents(line.employee_advance_recovery ?? 0);
  const allocations = [];
  for (const payment of eligibleAdvances(payments, line.employee_id, date)) {
    if (!needed) break;
    if (!await verifiedPayrollAdvance(stores, payment)) throw reconcile();
    for (const previous of payment.payroll_advance_recoveries ?? []) {
      const [journal, priorLine] = await Promise.all([stores.JournalEntry.get(previous.journal_id), stores.PayrollLine.get(previous.line_id)]);
      if (journal?.status !== 'posted' || journal.reversed_by_journal || journal.source_document_type !== 'PayrollRun' ||
          journal.source_document_id !== previous.run_id || priorLine?.payroll_id !== previous.run_id ||
          priorLine.employee_id !== line.employee_id || !priorLine.employee_advance_allocations?.some(item =>
            item.payment_id === payment.id && cents(item.amount) === cents(previous.amount))) throw reconcile();
    }
    const amount = Math.min(needed, cents(advanceBalance(payment)));
    allocations.push({payment_id:payment.id, account_id:payment.employee_advance_account_id, amount:amount / 100});
    needed -= amount;
  }
  if (needed) throw Error('The advance recovery exceeds this employee’s available advance on the payroll accrual date.');
  return allocations;
}

export async function recordAdvanceOffsets(stores, line, allocations, run, journal, date) {
  for (const allocation of allocations) {
    const payment = await stores.Payment.get(allocation.payment_id);
    const balance = cents(advanceBalance(payment)), applied = cents(allocation.amount);
    if (payment.party_id !== line.employee_id || applied > balance) throw reconcile();
    await stores.Payment.update(payment.id, {
      payroll_advance_outstanding:(balance - applied) / 100,
      payroll_advance_recovered:(cents(payment.amount) - balance + applied) / 100,
      payroll_advance_recoveries:[...(payment.payroll_advance_recoveries || []),
        {run_id:run.id, line_id:line.id, journal_id:journal.id, date, amount:allocation.amount}],
    });
  }
}
