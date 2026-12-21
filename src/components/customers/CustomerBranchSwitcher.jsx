import React from 'react';
import { ui } from '@/lib/i18n';

export default function CustomerBranchSwitcher({ customer, customers, onSelect }) {
  const parentId = customer.parent_id || customer.id;
  const parent = customers.find(row => row.id === parentId && !row.parent_id);
  const branches = customers.filter(row => row.parent_id === parentId && row.id !== parentId)
    .sort((a, b) => (a.business_name || '').localeCompare(b.business_name || ''));
  const choices = parent ? [parent, ...branches] : branches;
  if (choices.length < 2) return null;

  return <label className="flex min-w-0 flex-col gap-1 text-sm font-medium sm:flex-row sm:items-center sm:gap-3">
    {ui('Customer and branches')}
    <select aria-label={ui('Customer and branches')} value={customer.id}
      className="h-11 min-w-0 max-w-full rounded-lg border bg-white px-3 sm:max-w-md"
      onChange={event => {
        const target = choices.find(row => row.id === event.target.value);
        if (target) onSelect(target);
      }}>
      {choices.map(row => <option key={row.id} value={row.id}>
        {row.id === parent?.id ? ui('Main customer') : ui('Branch')} · {row.business_name}
      </option>)}
    </select>
  </label>;
}
