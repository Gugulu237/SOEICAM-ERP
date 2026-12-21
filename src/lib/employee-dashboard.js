import {ui} from './i18n.js';
import { availableCustody, roundMoney } from './field-pos.js';
import { isFinishedProduct } from './product-images.js';

export const DRIVER_ACTIVITY_LABELS = {
  get stock_received(){return ui('Load receipt confirmed');}, get delivery_plan(){return ui('Delivery plan saved');},
  get trip_started(){return ui("Departed");}, get trip_returned(){return ui("Back at base");}, get delivery_completed(){return ui("Delivery reported complete");},
  get delivery_partial(){return ui("Partial delivery reported");}, get delivery_failed(){return ui("Delivery unsuccessful");}, get incident(){return ui("Incident reported");},
};
export const isDeliveryActivity = (activity) => activity.type?.startsWith('delivery_');
export function latestDeliveryReports(activities = []) {
  const latest = new Map();
  [...activities].sort((a, b) => (a.recorded_at || '').localeCompare(b.recorded_at || '') || (a.id || '').localeCompare(b.id || '')).forEach((a) => {
    if (isDeliveryActivity(a) && a.order_id) latest.set(a.order_id, a);
  });
  return latest;
}
export function commercialSnapshot(data) {
  const sales = data?.sales || [], date = data?.date || '', start = data?.monthStart || '';
  const corrections=sales.filter(s=>s.status==='approved_posted'&&s.sale_reversal?.journal_id&&s.sale_reversal.date>=start&&s.sale_reversal.date<=date).map(s=>({...s,transaction_date:s.sale_reversal.date,total:-Number(s.total||0),subtotal:-Number(s.subtotal||0)}));
  const approved = [...sales.filter((s) => s.status === 'approved_posted' && s.transaction_date >= start && s.transaction_date <= date),...corrections];
  const customers = data?.customers || [];
  const monthlyCustomers = customers.filter(c => c.acquisition_date >= start && c.acquisition_date <= date);
  const verified = monthlyCustomers.filter(c => c.acquisition_verified === 'verified_unique').length;
  return {
    today: roundMoney(approved.filter((s) => s.transaction_date === date).reduce((sum, s) => sum + Number(s.total || 0), 0)),
    month: roundMoney(approved.reduce((sum, s) => sum + Number(s.total || 0), 0)),
    cash: roundMoney((data?.cash || []).reduce((sum, c) => sum + Math.max(0, Number(c.outstanding_amount) || 0), 0)),
    registered: monthlyCustomers.length,
    verified,
    corrections: sales.filter((s) => s.status === 'returned'), drafts: sales.filter((s) => s.status === 'draft'),
    waiting: sales.filter((s) => ['submitted', 'under_review', 'posting_failed'].includes(s.status)),
    stock: (data?.products || []).filter((p) => p.is_active !== false && isFinishedProduct(p)).map((p) => ({ ...p, quantity: availableCustody(data.balances || [], p.id, date) })).filter((p) => p.quantity > 0),
  };
}
