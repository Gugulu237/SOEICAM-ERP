import React from 'react';
import {formatAccountingXAF} from '@/lib/formatters';
import {ui} from '@/lib/i18n';

export default function HotesseEarnings({earnings,month}) {
  if(!earnings)return null;
  const metrics=[
    [ui('Monthly base salary'),earnings.base_salary],
    [ui('Sales awaiting confirmation'),earnings.pending_sales],
    [ui('Confirmed reported sales'),earnings.eligible_sales],
    [ui('Sales bonus ({0}%)',earnings.commission_rate_percent),earnings.commission],
    [ui(earnings.finalized?'Finalized gross salary':'Estimated monthly salary'),earnings.estimated_total],
  ];
  return <section className="rounded-2xl border bg-white p-4">
    <h2 className="font-semibold">{month?ui('Earnings for {0}',month):ui('My earnings this month')}</h2>
    <dl className="mt-3 grid gap-3 sm:grid-cols-3">{metrics.map(([label,value])=><div key={label} className="flex items-center justify-between gap-2 sm:block"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums sm:mt-1">{formatAccountingXAF(value)}</dd></div>)}</dl>
  </section>;
}
