import React from 'react';
import {ui} from '@/lib/i18n';
import {formatAccountingXAF,formatDate} from '@/lib/formatters';

export default function SalesPeriodSummary({data,period,onSelect}) {
  const totals=data?.totals, overview=data?.overview;
  const figures=[
    ['Revenue excluding tax',totals?.net,'subtotal'],
    ['Total sales',totals?.sales,'all'],
    ['Cash at sale',overview?.cash_sales,'collected'],
    ['Credit at sale',overview?.credit_sales,'credit'],
  ];
  return <section aria-label={ui('Sales summary')} className="rounded-xl border bg-card">
    <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-3 py-2.5 sm:px-4">
      <h2 className="font-semibold">{ui('Sales summary')}</h2>
      <p className="text-xs text-muted-foreground"><time dateTime={period.from}>{formatDate(period.from)}</time>{period.from!==period.to&&<> – <time dateTime={period.to}>{formatDate(period.to)}</time></>}</p>
    </header>
    <div className="grid grid-cols-2 gap-px bg-border lg:grid-cols-4">{figures.map(([label,value,kind])=>
      <button key={kind} type="button" aria-label={ui('View details: {0}',ui(label))} disabled={value==null}
        onClick={()=>onSelect({kind,title:ui(kind==='all'?'All posted sales and reversals':label)})}
        className={'min-w-0 p-3 text-left transition-colors hover:bg-muted focus-visible:z-10 sm:p-4 '+(kind==='subtotal'?'bg-secondary':'bg-card')}>
        <span className="block break-words text-xs font-semibold text-muted-foreground">{ui(label)}</span>
        <strong className="mt-1 block break-words text-lg tabular-nums sm:text-xl">{value==null?'—':formatAccountingXAF(value)}</strong>
        {kind==='all'&&<span className="mt-1 block text-[11px] text-muted-foreground">{ui('Includes tax')}</span>}
      </button>)}</div>
    <div className="flex flex-wrap gap-x-5 border-t px-3 sm:px-4">
      {[['Tax',totals?.tax,'tax'],['Posted transactions',totals?.count,'sales']].map(([label,value,kind])=>
        <button key={kind} type="button" aria-label={ui('View details: {0}',ui(label))} disabled={value==null}
          className="min-h-11 text-left text-xs text-muted-foreground hover:underline"
          onClick={()=>onSelect({kind,title:ui(kind==='sales'?'Posted sales · original rows':'Tax')})}>
          {ui(label)} <strong className="text-foreground tabular-nums">{value==null?'—':kind==='tax'?formatAccountingXAF(value):value}</strong>
        </button>)}
    </div>
  </section>;
}
