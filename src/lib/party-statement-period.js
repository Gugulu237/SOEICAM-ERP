import {roundMoney} from './field-pos.js';
import {isOpenCustomerInvoice} from './customer-receipt-status.js';
import {isUnpaidSupplierBill} from './purchase-workspace.js';

// Invoice, bill and payment dates are stored as local accounting dates.
export function inDocumentPeriod(date, {from = '', to = ''} = {}) {
  if (!from && !to) return true;
  return Boolean(date) && (!from || date >= from) && (!to || date <= to);
}

export function documentBalanceRegister(records, type, period, dueAsOf) {
  const customer = type === 'customer';
  const documents = records.filter(row => inDocumentPeriod(customer ? row.invoice_date : row.bill_date, period));
  const open = documents.filter(customer ? isOpenCustomerInvoice : isUnpaidSupplierBill);
  const overdue = open.filter(row => row.due_date && row.due_date < dueAsOf);
  const total = rows => roundMoney(rows.reduce((sum,row)=>sum + Number(row.balance),0));
  return {all:documents,open,overdue,outstandingAmount:total(open),overdueAmount:total(overdue)};
}

export function partyStatementPeriod(transactions, period = {}) {
  const sorted = [...transactions].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  let opening = 0, closing = 0, undated = 0;
  const rows = [];
  for (const transaction of sorted) {
    const {date, charge, credit} = transaction;
    if (!date && (period.from || period.to)) {
      undated++;
      continue;
    }
    if (period.to && date > period.to) break;
    closing = roundMoney(closing + charge - credit);
    if (period.from && date < period.from) opening = closing;
    else rows.push({...transaction, balance:closing});
  }
  return {opening, closing, rows, undated};
}

export function documentPeriodMetadata({from, to}) {
  if (!from && !to) return [['Period', 'All recorded dates']];
  return [...(from ? [['From', from]] : []), ...(to ? [['To', to]] : [])];
}
