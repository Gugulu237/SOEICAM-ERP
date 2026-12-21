import React from 'react';
import {ui} from '@/lib/i18n';

export default function CustomerDirectoryFilters({index, zones, zone, onZone, host, onHost, agent, onAgent}) {
  const select = (label, all, choices, value, change) => <label className="min-w-0 text-xs font-medium">{label}
    <select value={value} onChange={event => change(event.target.value)} className="mt-1 block h-11 w-full rounded-md border bg-white px-2 text-sm">
      <option value="">{all}</option><option value="unassigned">{ui('Unassigned')}</option>
      {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
    </select>
  </label>;
  return <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
    {onZone && select(ui('Delivery zone'),ui('All zones'),zones,zone,onZone)}
    {select(ui('Assigned hôtesse'),ui('All hôtesses'),index.hosts,host,onHost)}
    {select(ui('Acquiring agent'),ui('All agents'),index.agents,agent,onAgent)}
  </div>;
}
