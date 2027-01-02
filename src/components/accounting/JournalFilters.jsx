import React from 'react';
import {Plus, Search, X} from 'lucide-react';
import {ui} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {Input} from '@/components/ui/input';
import {Button} from '@/components/ui/button';
import {formatDate} from '@/lib/formatters';
import {JOURNAL_STATUSES} from '@/lib/journal-register';
import AccountingPeriodPicker from './AccountingPeriodPicker';

export default function JournalFilters({term, onTermChange, filters, onChange, sources, onPeriodValidityChange, periodReset, onNew, onClear, showClear}) {
  useLocaleRender();
  const orders={newest:'Newest entry date',oldest:'Oldest entry date',recorded:'Recently recorded'};
  const period=[filters.from && ui('From')+' '+formatDate(filters.from), filters.to && ui('To')+' '+formatDate(filters.to)].filter(Boolean).join(' · ') || ui('All dates');
  const set = (key,value) => onChange({...filters,[key]:value});
  const selectClass = 'min-h-11 w-full min-w-0 rounded-lg border border-input bg-white px-2 text-sm';
  return <div className="mb-4 space-y-3 rounded-xl border bg-white p-3 sm:p-4">
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[12rem] flex-1">
        <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/>
        <Input type="search" className="min-h-11 pl-9" value={term} onChange={event=>onTermChange(event.target.value)}
          maxLength={250} aria-label={ui('Search journals')} placeholder={ui('Search journal, memo, account or source reference')}/>
      </div>
      {onNew&&<Button type="button" onClick={onNew} className="min-h-11 gap-2"><Plus size={16}/>{ui('New Journal')}</Button>}
    </div>
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label={ui('Journal status')}>
      {JOURNAL_STATUSES.map(status=><button type="button" key={status.value} aria-pressed={filters.status===status.value}
        onClick={()=>set('status',status.value)} className={'min-h-11 rounded-lg px-3 text-sm font-medium transition-colors motion-reduce:transition-none '+(filters.status===status.value?'bg-primary text-primary-foreground':'text-muted-foreground hover:bg-muted')}>{status.label}</button>)}
    </div>
    <div className="flex flex-wrap items-start justify-between gap-2 border-t pt-2">
      <details className="min-w-0 flex-1">
        <summary className="cursor-pointer py-2 text-sm font-medium">
          {ui('Date, source and order')}
          <span className="mt-1 block text-xs font-normal text-muted-foreground">{[period, filters.source!=='all' && ui(filters.source.replace(/_/g,' ')), ui(orders[filters.order])].filter(Boolean).join(' · ')}</span>
        </summary>
        <div className="space-y-3 pt-2">
          <div className="grid grid-cols-2 gap-3 sm:max-w-lg">
            <label className="min-w-0 space-y-1 text-xs font-medium text-muted-foreground"><span>{ui('Source')}</span>
              <select className={selectClass} value={filters.source} onChange={event=>set('source',event.target.value)}>
                <option value="all">{ui('All sources')}</option>
                {sources.map(source=><option key={source} value={source}>{ui(source.replace(/_/g,' '))}</option>)}
              </select>
            </label>
            <label className="min-w-0 space-y-1 text-xs font-medium text-muted-foreground"><span>{ui('Sort journals')}</span>
              <select className={selectClass} value={filters.order} onChange={event=>set('order',event.target.value)}>
                {Object.entries(orders).map(([value,label])=><option key={value} value={value}>{ui(label)}</option>)}
              </select>
            </label>
          </div>
          <AccountingPeriodPicker key={periodReset} idPrefix="journal-entry-dates" allowOpen onValidityChange={onPeriodValidityChange}
            from={filters.from} to={filters.to} onChange={range=>onChange({...filters,...range})}/>
        </div>
      </details>
      {showClear&&<Button type="button" variant="ghost" size="sm" onClick={onClear}><X size={14} className="mr-1"/>{ui('Clear filters')}</Button>}
    </div>
  </div>;
}
