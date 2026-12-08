import React from 'react';
import {ui} from '@/lib/i18n';
import {formatAccountingXAF as money} from '@/lib/formatters';

export function fixedAssetSection(values) {
  const amounts = ['Gross cost', 'Accumulated Depreciation', 'Net Book Value'];
  return {
    title: ui('Fixed assets'),
    columns: [ui('Account'), ...amounts.map(label => ({label: ui(label), type: 'money'}))],
    rows: values.rows.map(({account, unallocated, gross, depreciation, net}) => [
      [account.account_number, unallocated ? ui('Unallocated depreciation') : account.name].filter(Boolean).join(' · '),
      gross, depreciation, net,
    ]),
    totals: [[ui('Total fixed assets'), values.gross, values.depreciation, values.net]],
  };
}

export default function FixedAssetPosition({values, onAccountOpen}) {
  const open = account => onAccountOpen?.(account, 'asset');
  const accountLink = account => onAccountOpen
    ? <button type="button" className="min-h-10 text-left underline decoration-slate-300 underline-offset-2" aria-label={ui('View journal entries for {0}', account.name)} onClick={() => open(account)}>{account.name}</button>
    : account.name;
  const section = fixedAssetSection(values);
  return <section className="mb-6">
    <h3 className="mb-2 text-sm font-semibold">{section.title}</h3>
    <div className="overflow-x-auto"><table className="w-full text-right text-xs tabular-nums">
      <thead className="border-b text-slate-600"><tr>{section.columns.map((column, index) =>
        <th key={index} scope="col" className={'p-1.5 align-bottom ' + (index === 0 ? 'text-left' : '')}>{column.label || column}</th>)}</tr></thead>
      <tbody>{values.rows.map(({account, unallocated, gross, depreciation, net}) =>
        <tr key={account.id} className="border-b border-slate-100">
          <th scope="row" className="p-1.5 text-left font-normal">{unallocated ? ui('Unallocated depreciation') : accountLink(account)}</th>
          <td className="p-1.5 whitespace-nowrap">{money(gross)}</td><td className="p-1.5 whitespace-nowrap">{money(depreciation)}</td>
          <td className="p-1.5 whitespace-nowrap font-semibold">{money(net)}</td>
        </tr>)}</tbody>
      <tfoot className="border-t"><tr>{section.totals[0].map((value, index) =>
        <th key={index} className={'p-1.5 ' + (index === 0 ? 'text-left' : 'whitespace-nowrap')}>{index === 0 ? value : money(value)}</th>)}</tr></tfoot>
    </table></div>
    <details className="mt-2 text-xs text-slate-600"><summary className="cursor-pointer py-2">{ui('Accumulated depreciation accounts')}</summary>
      {values.controls.map(account => <div key={account.id} className="flex items-center justify-between gap-2">
        <span>{account.account_number} {accountLink(account)}</span><span className="tabular-nums">{money(-account.amount)}</span>
      </div>)}
    </details>
  </section>;
}
