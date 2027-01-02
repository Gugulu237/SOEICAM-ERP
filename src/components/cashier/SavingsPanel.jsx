import React from 'react';
import {ArrowRightLeft, BookOpen, Landmark} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Link} from '@/lib/router';
import {formatAccountingXAF,formatDate} from '@/lib/formatters';
import {ui} from '@/lib/i18n';
import SavingsReceiptButton from './SavingsReceiptButton';

export function SavingsRecord({row,canOpenJournal=false,showKind=true}) {
  const capital=row.source==='capital_injection';
  const from=capital?ui('3100 Share Capital'):row.treasury_account_name;
  const to=capital?row.treasury_account_name:row.counterparty_account_name;
  return <div className="min-w-0 space-y-2">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      {showKind&&<h4 className="text-sm font-semibold">{ui(capital?'Capital deposit':'Account transfer')}</h4>}
      <p className={'break-words font-bold tabular-nums text-foreground '+(showKind?'text-base':'text-2xl')}>{formatAccountingXAF(row.amount)}</p>
    </div>
    <dl className="grid min-w-0 grid-cols-2 gap-3 text-sm">
      <div><dt className="text-xs text-muted-foreground">{ui('From account')}</dt><dd className="break-words font-medium">{from||'—'}</dd></div>
      <div><dt className="text-xs text-muted-foreground">{ui('Destination account')}</dt><dd className="break-words font-medium">{to||'—'}</dd></div>
    </dl>
    <p className="break-words text-xs text-muted-foreground">{[row.transaction_date&&formatDate(row.transaction_date),...new Set([row.transaction_number,row.reference].filter(Boolean))].filter(Boolean).join(' · ')}</p>
    {row.description&&<p className="break-words text-sm">{row.description}</p>}
    <div className="flex flex-wrap items-center gap-x-4 border-t">
      <SavingsReceiptButton fileUri={row.receipt_url}/>
      {canOpenJournal&&row.journal_id?<Link className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-primary underline" to={'/accounting/journals/'+encodeURIComponent(row.journal_id)}>
        <BookOpen size={14} aria-hidden="true"/>{ui('View journal')}{row.journal_number&&' · '+row.journal_number}
      </Link>:row.journal_number&&<span className="py-2 text-xs text-muted-foreground">{ui('Journal reference')} · {row.journal_number}</span>}
    </div>
  </div>;
}

export default function SavingsPanel({accounts,records,date,canAct,canOpenJournal,ready,open}) {
  return <section className="space-y-4 rounded-xl border bg-white p-4 sm:p-5">
    <div className="grid gap-2 sm:grid-cols-2">
      <Button className="min-h-12 gap-2" disabled={!canAct||accounts.length<2} onClick={()=>open('savings')}><ArrowRightLeft size={18}/>{ui('Record a transfer')}</Button>
      <Button className="min-h-12 gap-2" variant="outline" disabled={!canAct||!accounts.length} onClick={()=>open('capital')}><Landmark size={18}/>{ui('Deposit share capital')}</Button>
    </div>
    {ready&&accounts.length<2&&<p className="text-sm text-muted-foreground">{ui('Transfers require two active treasury accounts with separate ledger accounts.')}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
      <h3 className="font-semibold">{ui('Transfers and capital deposits')}</h3>
      <span className="text-sm text-muted-foreground">{formatDate(date)}</span>
    </div>
    {records.length?<ul className="divide-y">{records.map(row=><li key={row.id} className="py-3">
      <SavingsRecord row={row} canOpenJournal={canOpenJournal}/>
    </li>)}</ul>:ready&&<p className="py-2 text-sm text-muted-foreground">{ui('No transfers or capital deposits on this date.')}</p>}
  </section>;
}
