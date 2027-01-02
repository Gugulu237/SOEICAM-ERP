import React from 'react';
import {Link} from '@/lib/router';
import {ui} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import {canEditManualDraft,journalSourceReference} from '@/lib/journal-corrections';
import {isManualJournal,canReverseManualJournal} from '@/lib/journal-reversal';
import {formatAccountingXAF as money,formatDate} from '@/lib/formatters';
import {Button} from '@/components/ui/button';
import StatusBadge from '@/components/shared/StatusBadge';

function JournalReference({journal}) {
  const reference = journalSourceReference(journal);
  const id = journal.source_document_id;
  return <>
    {reference&&<p className="break-words text-xs">{ui('Source document reference')} · {reference}</p>}
    {id&&id!==reference&&<details className="min-w-0 text-xs text-muted-foreground">
      <summary className="w-fit cursor-pointer py-2">{ui('Source document ID')}</summary>
      <p className="break-all pb-2">{id}</p>
    </details>}
  </>;
}

function JournalActions({journal, onEdit, onCorrect, onReverse, onDelete, onPost, working, canReverse}) {
  const draft=journal.status==='draft' && isManualJournal(journal);
  const reversible=canReverse && canReverseManualJournal(journal);
  const actions=[
    [canEditManualDraft(journal) && onEdit,'Edit draft'],
    [draft && onPost,'Post this draft'],
    [reversible && onCorrect,'Correct journal'],
    [reversible && onReverse,'Reverse this journal'],
    [canReverse && draft && onDelete,'Delete draft journal'],
  ].filter(([run])=>run);
  if(!actions.length)return null;
  return <details className="text-sm">
    <summary className="w-fit cursor-pointer rounded-md py-2 font-medium text-primary focus-visible:outline-primary"
      aria-label={ui('Actions for journal {0}',journal.journal_number||journal.id)}>{ui('Actions')}</summary>
    <div className="flex flex-wrap gap-1 pb-1">{actions.map(([run,label])=><Button key={label} type="button" size="sm" variant="outline" disabled={working} onClick={()=>run(journal)}>{ui(label)}</Button>)}</div>
  </details>;
}

export default function JournalTable({rows,journalHref,onOpen,...actions}) {
  useLocaleRender();
  const phone=usePhoneLayout();
  if(!rows.length)return <p className="rounded-lg border bg-white p-8 text-center text-muted-foreground">{ui('No journals match these filters.')}</p>;
  const status=journal=><StatusBadge status={journal.reversed_by_journal?'reversed':journal.status}/>;
  const source=journal=>ui((journal.source_module||'manual').replace(/_/g,' '));
  const showActions=Boolean(actions.onEdit || actions.onPost || actions.canReverse);
  if(phone)return <div data-sleek-journal-list className="divide-y overflow-hidden rounded-xl border bg-white">
    {rows.map(journal=><article key={journal.id} className="px-3 py-2">
      <Link to={journalHref(journal)} className="block min-h-16 w-full space-y-1 text-left">
        <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>{formatDate(journal.entry_date)} · {journal.journal_number}</span>{status(journal)}</span>
        <strong className="block break-words text-sm">{journal.description || journal.journal_number}</strong>
        <span className="block text-xs text-muted-foreground">{source(journal)}</span>
        <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums"><span>{ui('Debit')} <strong>{money(journal.total_debit||0)}</strong></span><span>{ui('Credit')} <strong>{money(journal.total_credit||0)}</strong></span></span>
      </Link>
      <JournalReference journal={journal}/>
      <JournalActions journal={journal} {...actions}/>
    </article>)}
  </div>;
  return <div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full text-sm">
    <thead><tr className="border-b bg-slate-50 text-left text-xs text-muted-foreground">
      {[ui('Journal'),ui('Description'),ui('Debit'),ui('Credit'),ui('Status'),...(showActions?[ui('Actions')]:[])].map((label,index)=><th key={label} scope="col" className={'px-3 py-2 '+([2,3].includes(index)?'text-right':'')}>{label}</th>)}
    </tr></thead>
    <tbody>{rows.map(journal=><tr key={journal.id} className="cursor-pointer border-b border-slate-100 align-top last:border-0 hover:bg-slate-50" onClick={event=>{if(!event.target.closest('button,a,details'))onOpen(journal);}}>
      <td className="whitespace-nowrap px-3 py-3">
        <Link to={journalHref(journal)} className="font-semibold text-primary underline-offset-2 hover:underline" aria-label={ui('Open journal {0}',journal.journal_number||journal.id)}>{journal.journal_number||ui('Open journal')}</Link>
        <span className="mt-1 block text-xs text-muted-foreground">{formatDate(journal.entry_date)}</span>
      </td>
      <td className="min-w-32 max-w-lg break-words px-3 py-3"><Link to={journalHref(journal)} className="block text-left hover:underline">{journal.description||journal.journal_number}</Link>
        <span className="mt-1 block text-xs text-muted-foreground">{source(journal)}{journal.source_document_type&&' · '+journal.source_document_type}</span>
        <JournalReference journal={journal}/>
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{money(journal.total_debit||0)}</td>
      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{money(journal.total_credit||0)}</td>
      <td className="px-3 py-3">{status(journal)}{Math.round((Number(journal.total_debit||0)-Number(journal.total_credit||0))*100)!==0&&<span className="mt-1 block text-xs text-amber-800">{ui('Out of balance')}</span>}</td>
      {showActions&&<td className="px-3 py-1.5"><JournalActions journal={journal} {...actions}/></td>}
    </tr>)}</tbody></table></div>;
}
