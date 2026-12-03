import React from 'react';
import {ui} from '@/lib/i18n';

export default function StatementExcelComparison({choice,onChange,period}){
  return <div className="self-end text-xs text-slate-600">
    <label className="flex flex-col gap-1 font-medium">{ui('Excel comparison')}
      <select className="h-10 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900" value={choice} onChange={event=>onChange(event.target.value)}>
        <option value="none">{ui('No comparison')}</option>
        <option value="previous">{ui('Previous period')}</option>
        <option value="year">{ui('Same period last year')}</option>
      </select>
    </label>
    {period&&<p className="mt-1 tabular-nums">{period.from} – {period.to}</p>}
  </div>;
}
