import {orderCashInvoiceFilter,customerReceivableFilter} from './customer-receipt-status.js';
import {CUSTOMER_SALE_STATUSES} from './customer-mobile-summary.js';
import {businessDate} from './business-date.js';
import {ui} from './i18n.js';

export function customerOpenInvoiceQuery(customerId) {
  return {
    customer_id: customerId,
    status: { $in: ['posted', 'partially_paid', 'overdue'] },
    balance: { $gt: 0 },
    ...customerReceivableFilter,
  };
}

// Each query groups by customer rather than invoice or field-supply ID. A batch
// can therefore never produce more groups than the requested customer count.
export async function loadCustomerPaymentStatuses(entities, ids, asOf=businessDate()) {
  const customers=[...new Set(ids)];
  const summaries=Object.fromEntries(customers.map(id=>[id,{status:'no_invoices',outstanding:0,paid:0,overdue:0,pending:0}]));
  for(let first=0;first<customers.length;first+=1000){
    const batch=customers.slice(first,first+1000), customerIds={$in:batch};
    const scope={customer_id:customerIds,status:{$in:CUSTOMER_SALE_STATUSES}};
    const grouped={groupBy:'customer_id',limit:batch.length};
    const [cash,receivables,overdue,pending]=await Promise.all([
      entities.Invoice.aggregate({...grouped,query:{...scope,...orderCashInvoiceFilter},sum:'total'}),
      entities.Invoice.aggregate({...grouped,query:{...scope,...customerReceivableFilter},sum:['balance','amount_paid']}),
      entities.Invoice.aggregate({...grouped,query:{...customerOpenInvoiceQuery(customerIds),due_date:{$lt:asOf}},sum:'balance'}),
      entities.Payment.aggregate({groupBy:'party_id',limit:batch.length,query:{party_id:customerIds,payment_type:'customer_payment',status:{$in:['awaiting_cashier','pending_approval','approved']}},sum:'amount'}),
    ]);
    if([cash,receivables,overdue,pending].some(result=>result.truncated))throw Error(ui('Payment summaries exceed the available limit.'));
    for(const row of cash.rows){
      const summary=summaries[row.customer_id];
      summary.paid=Number(row.sum_total);
      summary.status='paid';
    }
    for(const row of receivables.rows){
      const summary=summaries[row.customer_id];
      summary.paid=(Math.round(summary.paid*100)+Math.round(Number(row.sum_amount_paid)*100))/100;
      summary.outstanding=Number(row.sum_balance);
      summary.status=summary.outstanding<=0?'paid':summary.paid>0?'partially_paid':'unpaid';
    }
    for(const row of overdue.rows){
      summaries[row.customer_id].overdue=Number(row.sum_balance);
      summaries[row.customer_id].status='overdue';
    }
    for(const row of pending.rows)summaries[row.party_id].pending=Number(row.sum_amount);
  }
  return summaries;
}

export function headquartersDeliveryBalancesQuery(headquarters, branches) {
  if (!headquarters?.id || headquarters.parent_id) return null;
  const branchIds = [...new Set(branches.filter(branch => branch.id && branch.id !== headquarters.id && branch.parent_id === headquarters.id).map(branch => branch.id))].sort();
  if (!branchIds.length) return null;
  return {
    ...customerOpenInvoiceQuery(headquarters.id),
    location_id: { $in: branchIds },
    accounting_source: { $ne: 'opening_balances' },
    opening_batch_id: { $in: ['', null] },
  };
}

export function branchTotalDue(branch, headquartersDue) {
  const ownBalance = customerAccountBalance(branch);
  if (ownBalance === null || headquartersDue == null) return null;
  return (Math.max(0, Math.round(ownBalance * 100)) + Math.round(headquartersDue * 100)) / 100;
}

export function headquartersDueForBranch(balances, branchId) {
  return balances ? balances.get(branchId) ?? 0 : null;
}

export function customerAccountBalance(customer) {
  const balance = customer?.balance;
  return (typeof balance === 'number' || typeof balance === 'string' && balance.trim()) && Number.isFinite(Number(balance)) ? Number(balance) : null;
}

export function customerGroupBalance(headquarters, branches) {
  const accounts = new Map([[headquarters.id, headquarters]]);
  for (const branch of branches) {
    if (branch.id && branch.id !== headquarters.id && branch.parent_id === headquarters.id) accounts.set(branch.id, branch);
  }
  let cents = 0;
  for (const customer of accounts.values()) {
    const balance = customerAccountBalance(customer);
    if (balance === null) return null;
    cents += Math.round(balance * 100);
  }
  return cents / 100;
}
