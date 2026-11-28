'use client';

import React from 'react';
import {CalendarDays} from 'lucide-react';
import {useLocaleRender} from '@/lib/localization';
import {businessDate} from '@/lib/business-date';
import {Input} from '@/components/ui/input';

const options = [
  ['today','Today','Aujourd’hui'], ['week','This week','Cette semaine'], ['month','This month','Ce mois-ci'],
  ['previous_month','Previous month','Mois précédent'], ['quarter','This quarter','Ce trimestre'],
  ['year','This year','Cette année'], ['select_month','Choose a month','Choisir un mois'],
  ['custom','Custom dates','Dates personnalisées'],
];

export default function PromotionPeriodSelector({value,onChange}) {
  const fr = useLocaleRender()==='fr', today=businessDate();
  const update = (key,next) => onChange({...value,[key]:next});
  return <div className="flex min-w-0 flex-wrap items-end gap-x-3 gap-y-2">
    <label className="grid min-w-40 flex-1 gap-1 text-xs font-medium sm:flex-none">
      <span className="flex items-center gap-1.5"><CalendarDays size={15} aria-hidden="true"/>{fr?'Période':'Period'}</span>
      <select value={value.preset} onChange={event=>update('preset',event.target.value)} className="h-11 rounded-lg border bg-background px-3 text-sm">
        {options.map(([key,en,french])=><option key={key} value={key}>{fr?french:en}</option>)}
      </select>
    </label>
    {value.preset==='select_month'&&<label className="grid min-w-0 gap-1 text-xs font-medium">
      {fr?'Mois':'Month'}<Input className="h-11" type="month" max={today.slice(0,7)} value={value.month} onChange={event=>update('month',event.target.value)}/>
    </label>}
    {value.preset==='custom'&&[['from',fr?'Du':'From'],['to',fr?'Au':'To']].map(([field,label])=><label key={field} className="grid min-w-0 gap-1 text-xs font-medium">
      {label}<Input className="h-11" type="date" max={today} min={field==='to'?value.from:undefined}
        value={value[field]} onChange={event=>update(field,event.target.value)}/>
    </label>)}
  </div>;
}
