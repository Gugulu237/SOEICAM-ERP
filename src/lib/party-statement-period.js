import {roundMoney} from './field-pos.js';

// Invoice, bill and payment dates are stored as local accounting dates.
export function inDocumentPeriod(date, {from = '', to = ''} = {}) {
  if (!from && !to) return true;
  return Boolean(date) && (!from || date >= from) && (!to || date <= to);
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
