/* localized-metadata */
import {ui} from './i18n.js';
const reportedStates = new Set(['submitted', 'under_review', 'approved_posted', 'posting_failed']);
const money = value => Math.round(value * 100) / 100;
export function fieldSupplyPayment(sale) {
  const total = money(Number(sale.total)), collected = sale.payment_type === 'credit' ? 0 : money(Number(sale.amount_collected ?? sale.total));
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(collected) || collected < 0 || collected > total) throw new Error('Invalid supply payment amounts');
  return { total, collected, due: money(total - collected) };
}
export function dailySupplySummary(sales, from, to=from) {
  const inPeriod=date=>date>=from&&date<=to;
  const rows = sales.filter(sale => inPeriod(sale.transaction_date) && reportedStates.has(sale.status));
  const sum = (items, key) => money(items.reduce((total, row) => total + Math.max(0, Number(row[key]) || 0), 0));
  const corrections=sales.filter(s=>s.sale_reversal?.journal_id&&inPeriod(s.sale_reversal.date));
  const reversed=type=>sum(corrections.filter(s=>!type||s.payment_type===type),'total');
  return { count: rows.length, cash: money(sum(rows.filter(row => row.payment_type === 'cash'), 'total')-reversed('cash')),
    credit: money(sum(rows.filter(row => row.payment_type === 'credit'), 'total')-reversed('credit')), collected: sum(rows, 'amount_collected'),
    due: sum(rows, 'amount_due'), approved: money(sum(rows.filter(row => row.status === 'approved_posted'), 'total')-reversed()),
    pending: rows.filter(row => row.status !== 'approved_posted').length };
}
export function commercialGoals(employee, verified, approvedTotal) {
  const target = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
  return [
    { get label(){return ui("Verified new customers");}, actual: verified, target: target(employee?.monthly_customer_target), money: false },
    { get label(){return ui("Recorded supplies including tax");}, actual: approvedTotal, target: target(employee?.monthly_supply_target), money: true },
  ];
}
