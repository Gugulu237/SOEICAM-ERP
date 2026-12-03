import { buildPaymentQuery } from '@/lib/payment-register';
import { useCallback, useEffect, useRef, useState } from 'react';
import { erp } from '@/api/erpClient';

export default function usePaymentRegister() {
  const [filters, updateFilters] = useState({ type: 'customer_payment', status: 'all', q: '', from: '', to: '' });
  const requestId=useRef(0);
  const [page, setPage] = useState({ items: [], has_more: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const setFilters=next=>{
    requestId.current++;
    setLoading(true);
    setError('');
    setPage({items:[],has_more:false});
    updateFilters(next);
  };
  const load = useCallback(async (cursor) => {
    const request=++requestId.current;
    setLoading(true); setError('');
    try {
      const query = buildPaymentQuery(filters);
      const result = await erp.entities.Payment.filter(query, { sort: '-created_date', limit: 50, ...(cursor ? { cursor } : {}) });
      const ids = result.items.map(p => p.id);
      const allocations = ids.length ? (await erp.entities.PaymentAllocation.filter({ payment_id: { $in: ids } }, { limit: 1000, include_total: false })).items : [];
      const invoiceIds = [...new Set([...result.items.flatMap(p => [...(p.receipt_allocations || []).map(a => a.invoice_id), ...(p.allocated_to_invoices || '').split(',').filter(Boolean)]), ...allocations.filter(a => a.document_type === 'invoice').map(a => a.document_id)])];
      const invoices = invoiceIds.length ? (await erp.entities.Invoice.filter({ id: { $in: invoiceIds } }, { limit: 1000, include_total: false, fields: ['invoice_number', 'total', 'amount_paid', 'balance', 'status'] })).items : [];
      const invoiceMap = Object.fromEntries(invoices.map(i => [i.id, i]));
      const items = result.items.map(p => {
        const links = p.receipt_allocations?.length ? p.receipt_allocations : allocations.filter(a => a.payment_id === p.id && a.document_type === 'invoice').map(a => ({ invoice_id: a.document_id, invoice_number: a.document_number, amount: a.amount }));
        const related = links.length ? links : (p.allocated_to_invoices || '').split(',').filter(Boolean).map(invoice_id => ({ invoice_id }));
        return { ...p, invoices: related.map(a => ({ ...a, invoice: invoiceMap[a.invoice_id] })) };
      });
      if(request===requestId.current)setPage(prev => ({ ...result, items: cursor ? [...prev.items, ...items] : items }));
    } catch (e) { if(request===requestId.current)setError(e.message); }
    finally { if(request===requestId.current)setLoading(false); }
  }, [filters]);
  useEffect(() => {
    const timer = setTimeout(() => load(), 250);
    return () => { clearTimeout(timer);requestId.current++; };
  }, [load]);
  useEffect(() => {
    let timer;
    const unsubscribe = erp.entities.Payment.subscribe(() => { clearTimeout(timer); timer = setTimeout(() => load(), 700); });
    return () => { clearTimeout(timer); unsubscribe(); };
  }, [load]);
  return { filters, setFilters, page, loading, error, refresh: () => load(), loadMore: () => load(page.next_cursor) };
}
