import {isOpeningRecord} from './opening-records.js';
import {CUSTOMER_SALE_STATUSES} from './customer-mobile-summary.js';

export const dashboardInvoiceStatuses = CUSTOMER_SALE_STATUSES;

export function dashboardSalesPath(tab,from,to) {
  return '/sales?'+new URLSearchParams({tab,scope:'posted',from,to});
}

// The GM tracks invoice documents and field supplies separately. A supply can
// later receive an invoice, so these are independent views of source records.
export function dashboardSalesRows(rows, kind, from, to) {
  return rows.filter(row => {
    if (kind === 'invoices') {
      return dashboardInvoiceStatuses.includes(row.status) && !isOpeningRecord(row)
        && row.invoice_date >= from && row.invoice_date <= to;
    }
    const date = row.transaction_date;
    return kind === 'field' && row.status === 'approved_posted'
      && typeof row.journal_id === 'string' && Boolean(row.journal_id.trim())
      && /^\d{4}-\d{2}-\d{2}$/.test(date || '') && date >= from && date <= to
      && Number.isFinite(Date.parse(date + 'T12:00:00Z'))
      && new Date(date + 'T12:00:00Z').toISOString().slice(0, 10) === date;
  });
}
