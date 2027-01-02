import React from 'react';
import { CalendarDays, ChevronDown } from 'lucide-react';
import { ui } from '@/lib/i18n';
import { formatDate } from '@/lib/formatters';

export default function FinancePeriodControls({ phone, label, period, title, valid = true, children, className = '' }) {
  if (!phone) return <div className={className}>{children}</div>;
  let rangeLabel = label;
  if (period) {
    const from = formatDate(period.from), to = formatDate(period.to);
    if (from && to) rangeLabel = from+' – '+to;
    else if (from || to) rangeLabel = ui(from ? 'From' : 'To')+' '+(from || to);
    else rangeLabel = ui('All dates');
  }
  return <>
    <p className="hidden print:block">{title || ui('Reporting period')} · {rangeLabel}</p>
    <details className="group mb-3 min-w-0 rounded-xl border bg-white print:hidden">
    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
      <CalendarDays size={17} aria-hidden="true" className="shrink-0 text-slate-600"/>
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-slate-600">{title || ui('Reporting period')}</span>
        <strong className={'break-words font-semibold ' + (valid ? 'text-slate-900' : 'text-red-700')}>
          {valid ? rangeLabel : ui('Choose a valid date range.')}
        </strong>
      </span>
      <ChevronDown size={17} aria-hidden="true" className="shrink-0 text-slate-600 group-open:rotate-180"/>
    </summary>
    <div className="flex min-w-0 flex-wrap items-end gap-3 border-t p-3">{children}</div>
    </details>
  </>;
}
