import React from 'react';
import {AlertTriangle, CheckCircle2} from 'lucide-react';
import {ui} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {formatAccountingXAF} from '@/lib/formatters';

export default function JournalStats({report,ledger,error}) {
  useLocaleRender();
  const balanced = ledger && Math.round(Number(ledger.difference)*100) === 0;
  return <section aria-label={ui('Journal summary')} className="mb-4 space-y-2">
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-4">
      {[[ui('Journals in view'), report?.total], [ui('Drafts in view'), report?.counts.draft],
        [ui('Posted debits'), report && formatAccountingXAF(report.debit)], [ui('Posted credits'), report && formatAccountingXAF(report.credit)]].map(([label,value])=>
        <div key={label} className="min-w-0 bg-white p-3 sm:p-4">
          <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
          <dd className="mt-1 break-words text-base font-semibold tabular-nums sm:text-lg">{value ?? '—'}</dd>
        </div>)}
    </dl>
    {report&&<p className="px-1 text-xs text-muted-foreground">{ui('Posted totals include matching reversals. Drafts are counted separately.')}</p>}
    <div className={'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-2 text-xs '+(ledger&&!balanced||error?'bg-amber-50 text-amber-900':'bg-slate-50 text-slate-600')}>
      <strong>{ui('Ledger check across all dates')}</strong>
      {error ? ui('Ledger check unavailable') : !ledger ? ui('Checking…') : <>
        <span className="inline-flex items-center gap-1 font-medium">
          {balanced?<><CheckCircle2 size={14}/>{ui('Debits equal credits')}</>:<><AlertTriangle size={14}/>{ui('Out by {0}',formatAccountingXAF(Math.abs(ledger.difference)))}</>}
        </span>
        <span className="tabular-nums">{ui('Dr {0} · Cr {1}',formatAccountingXAF(ledger.debit),formatAccountingXAF(ledger.credit))}</span>
      </>}
    </div>
  </section>;
}
