import React from 'react';
import {ChevronDown} from 'lucide-react';
import {ui} from '@/lib/i18n';

export default function CustomerDirectoryFilters({index, zones, zone, onZone, host, onHost, agent, onAgent, matches, onClear, compact = false}) {
  const select = (label, all, choices, value, change) => <label className="min-w-0 text-xs font-medium">{label}
    <select value={value} onChange={event => change(event.target.value)} className="mt-1 block h-11 w-full rounded-md border bg-white px-2 text-sm">
      <option value="">{all}</option><option value="unassigned">{ui('Unassigned')}</option>
      {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
    </select>
  </label>;
  const count=[zone,host,agent].filter(Boolean).length;
  const results=ui(matches===1?'1 matching record':'{0} matching records',matches);
  const fields=<div className="grid gap-2 sm:grid-cols-3">
    {onZone && select(ui('Delivery zone'),ui('All zones'),zones,zone,onZone)}
    {select(ui('Assigned hôtesse'),ui('All hôtesses'),index.hosts,host,onHost)}
    {select(ui('Acquiring agent'),ui('All agents'),index.agents,agent,onAgent)}
  </div>;
  const clear=onClear&&<button type="button" onClick={onClear} className="min-h-11 text-sm font-semibold text-primary underline">{ui('Clear filters')}</button>;
  if(compact)return <div className="flex flex-wrap items-start justify-between gap-x-2">
    <details className="group min-w-0 flex-1 rounded-lg border bg-card">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span>{ui('Filters')}{count>0&&' ('+count+')'}</span>
        <span role="status" className="ml-auto text-xs font-normal text-muted-foreground">{results}</span>
        <ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open:rotate-180"/>
      </summary>
      <div className="border-t p-3">{fields}</div>
    </details>{clear}
  </div>;
  return <div className="mb-3">{fields}<div className="mt-2 flex items-center justify-between gap-3"><span role="status" className="text-sm text-muted-foreground">{results}</span>{clear}</div></div>;
}
