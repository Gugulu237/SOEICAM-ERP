
import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { erp } from '@/api/erpClient';
import {loadCustomerPaymentStatuses} from '@/lib/customer-billing-summary';

export default function useCustomerPaymentStatus(customers, enabled) {
  const client = useQueryClient();
  const ids = customers.map(c => c.id);
  const query = useQuery({
    queryKey: ['customer-payment-status', ids], enabled: enabled && ids.length > 0,
    queryFn: () => loadCustomerPaymentStatuses(erp.entities, ids),
    staleTime: 30000, refetchOnMount: 'always', refetchOnWindowFocus: true,
  });
  useEffect(() => {
    if (!enabled) return;
    let timer;
    const refresh = () => { clearTimeout(timer); timer = setTimeout(() => client.invalidateQueries({ queryKey: ['customer-payment-status'] }), 1000); };
    const stopPayments = erp.entities.Payment.subscribe(refresh);
    const stopInvoices = erp.entities.Invoice.subscribe(refresh);
    return () => { clearTimeout(timer); stopPayments(); stopInvoices(); };
  }, [client, enabled]);
  return query;
}