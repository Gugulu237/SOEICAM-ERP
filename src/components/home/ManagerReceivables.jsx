import React from 'react';
import {ChevronRight} from 'lucide-react';
import {Link} from '@/lib/router';
import {ui} from '@/lib/i18n';
import {formatAccountingXAF, formatDate} from '@/lib/formatters';
import {useWorkspaceAccess} from './WorkspaceAccess';

export default function ManagerReceivables({summary, date, ready, preview}) {
  const {canOpen}=useWorkspaceAccess();
  if (!canOpen('/accounting/receivables')) return null;
  const records=[...summary.overdue].sort((a,b)=>Number(b.balance)-Number(a.balance) || a.due_date.localeCompare(b.due_date));
  return <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label={ui('Overdue invoices')}>
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <div><h2 className="text-base font-semibold">{ui('Overdue invoices')}</h2>
        {ready && <p className="text-xs text-muted-foreground">{ui('{0} overdue as of {1}',records.length,formatDate(date))}</p>}
      </div>
      {ready && records.length>0 && <strong className="text-lg tabular-nums">{formatAccountingXAF(summary.overdueAmount)}</strong>}
    </header>
    {!ready ? <p role="status" className="mt-3 text-sm text-muted-foreground">{ui('Waiting for receivables.')}</p>
      : !records.length ? <p className="mt-3 text-sm text-muted-foreground">{ui('No overdue posted invoices.')}</p>
      : <ul className="mt-2 divide-y">{records.slice(0,5).map(invoice=>{
        const target=invoice.detail_path;
        const content=<><span className="min-w-0 flex-1"><strong className="block break-words text-sm font-medium">{invoice.customer_name || invoice.invoice_number}</strong>
          <span className="text-xs text-muted-foreground">{[invoice.customer_name && invoice.invoice_number, ui('Due {0}',formatDate(invoice.due_date))].filter(Boolean).join(' · ')}</span></span>
          <span className="shrink-0 text-sm font-semibold tabular-nums">{formatAccountingXAF(invoice.balance)}</span></>;
        const style="flex min-h-12 items-center gap-2 py-2";
        return <li key={invoice.id}>{target && !preview && canOpen(target) ? <Link to={target} className={style+' rounded-md hover:text-primary'}>{content}<ChevronRight size={15} aria-hidden="true"/></Link> : <div className={style}>{content}</div>}</li>;
      })}</ul>}
    {ready && records.length>5 && <p className="mt-2 text-xs text-muted-foreground">{ui('Showing the five largest overdue balances.')}</p>}
    {!preview && ready && records.length>0 && <Link to="/accounting/receivables" className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline">{ui('View receivables')}</Link>}
  </section>;
}
