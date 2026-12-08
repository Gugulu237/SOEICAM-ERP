/* localized-metadata */
import {isOpeningRecord} from './opening-records.js';
import {businessDate} from './business-date.js';
import {readAll} from './field-pos.js';
import {presetRange} from './expense-register.js';
import {dateRangeQuery} from './record-period-query.js';
// Aggregates a quick financial health snapshot for a chosen period.
import { erp } from "@/api/erpClient";

const SPOILAGE_TYPES = ["damage", "expiry"];

export function pulsePreset(key, today = businessDate()) {
  if (key === 'today') return {from: today, to: today};
  if (key === 'week') {
    const monday = new Date(today + 'T12:00:00Z');
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
    return {from: monday.toISOString().slice(0, 10), to: today};
  }
  return presetRange(key, today);
}

function sum(rows, field) {
  return rows.reduce((s, r) => s + (Number(r[field]) || 0), 0);
}

// Returns cash position plus period totals for sales, purchases, expenses and spoilage.
export async function getFinancePulse(period, {includePurchases=true}={}) {
  const dates = dateRangeQuery(period);
  const hasBounds = Boolean(period.from || period.to);
  const dated = field => hasBounds ? {[field]: dates} : {};
  const spoilageQuery = {movement_type: {$in: SPOILAGE_TYPES}};
  if (hasBounds) {
    spoilageQuery.$or = [
      {movement_date: dates},
      {movement_date: {$in: [null, '']}, created_date: dateRangeQuery(period, {timestamp: true})},
    ];
  }
  const [accounts, invoices, purchases, periodExpenses, movements] = await Promise.all([
    readAll(erp.entities.TreasuryAccount, {is_active: true}, 'id'),
    readAll(erp.entities.Invoice, dated('invoice_date'), 'id'),
    includePurchases ? readAll(erp.entities.PurchaseOrder, dated('order_date'), 'id') : [],
    readAll(erp.entities.TreasuryTransaction, {transaction_type: 'expense', ...dated('transaction_date')}, 'id'),
    readAll(erp.entities.StockMovement, spoilageQuery, 'id'),
  ]);
  const periodInvoices = invoices.filter(row => !isOpeningRecord(row) && !['cancelled', 'draft'].includes(row.status));
  const periodPurchases = purchases.filter(row => !['cancelled', 'draft'].includes(row.status));
  const periodSpoilage = movements.filter(row => row.status !== 'reversed');

  const cashByType = {};
  accounts.forEach(a => { cashByType[a.account_type] = (cashByType[a.account_type] || 0) + (a.balance || 0); });

  const sales = sum(periodInvoices, "total");
  const collected = sum(periodInvoices, "amount_paid");
  const purchasesTotal = sum(periodPurchases, "total");
  const expenses = sum(periodExpenses, "amount");
  const spoilage = sum(periodSpoilage, "total_value");

  return {
    from: period.from, to: period.to,
    cashTotal: accounts.reduce((s, a) => s + (a.balance || 0), 0),
    accounts,
    cashByType,
    sales,
    collected,
    outstanding: sales - collected,
    salesCount: periodInvoices.length,
    purchases: purchasesTotal,
    purchasesCount: periodPurchases.length,
    expenses,
    expensesCount: periodExpenses.length,
    spoilage,
    spoilageCount: periodSpoilage.length,
    spoilageLines: periodSpoilage,
    expenseLines: periodExpenses,
    netPosition: sales - purchasesTotal - expenses - spoilage,
  };
}

// Groups a set of rows by a label field and returns the biggest contributors.
export function topBy(rows, labelField, valueField, limit = 5) {
  const map = {};
  rows.forEach(r => {
    const key = r[labelField] || "Unspecified";
    map[key] = (map[key] || 0) + (Number(r[valueField]) || 0);
  });
  return Object.entries(map)
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);
}
