// Ordinary cash sales settle at sale or through the cash clearing account.
// An opening receivable or outstanding field supply still belongs to the customer.
export const isOrderCashInvoice = invoice => invoice.payment_type === 'cash' && !invoice.field_sale_id && !invoice.opening_batch_id;

// SQL treats a missing JSON reference as NULL; older imports also use empty strings.
export const orderCashInvoiceFilter = {
  payment_type:'cash', field_sale_id:{$in:['',null]}, opening_batch_id:{$in:['',null]},
};
export const customerReceivableFilter = {
  $or:[{payment_type:{$ne:'cash'}}, {field_sale_id:{$nin:['',null]}}, {opening_batch_id:{$nin:['',null]}}],
};

export const openCustomerInvoiceStatuses = ['posted','partially_paid','overdue'];
export const isOpenCustomerInvoice = row => openCustomerInvoiceStatuses.includes(row.status) && Number(row.balance) > 0 && !isOrderCashInvoice(row);

export function isConfirmedPendingCustomerReceipt(payment) {
  const allocations = payment.receipt_allocations;
  const snapshotInvoices = payment.receipt_posting_snapshot?.invoices;
  return payment.payment_type === 'customer_payment' && ['pending_approval','approved'].includes(payment.status) &&
    Boolean(payment.cashier_confirmed_by && payment.treasury_account_id && payment.party_id && payment.payment_number) &&
    typeof payment.payment_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payment.payment_date) &&
    Number.isFinite(Number(payment.amount)) && Number(payment.amount) > 0 &&
    Boolean((Array.isArray(allocations) && allocations.length) || (Array.isArray(snapshotInvoices) && snapshotInvoices.length));
}
