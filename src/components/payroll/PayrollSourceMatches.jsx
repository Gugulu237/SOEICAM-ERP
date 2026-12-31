import React from 'react';
import {formatDate,formatAccountingXAF as money} from '@/lib/formatters';
import {ui} from '@/lib/i18n';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

const toCents=value=>{
  const n=Number(value);
  return Number.isFinite(n)&&Math.round(n*100)/100===n?Math.round(n*100):NaN;
};

export function initialSalaryMatches(sources) {
  return sources.map(source=>({sourceLineId:source.line_id,employeeId:source.employee_id||'',amount:String(source.amount)}));
}

export function salaryMatchReview(sources,rows,lines) {
  const payslips=new Map(lines.map(line=>[line.employee_id,line]));
  const sourcesById=new Map(sources.map(source=>[source.line_id,source]));
  const assigned=new Map(),employeeTotals=new Map(),pairs=new Set();
  let valid=sources.length>0 && rows.length>0 && rows.length<=300;
  for(const row of rows){
    const source=sourcesById.get(row.sourceLineId),cents=toCents(row.amount);
    const pair=JSON.stringify([row.sourceLineId,row.employeeId]);
    if(!(cents>0) || !source || !payslips.has(row.employeeId) || pairs.has(pair) || source.employee_id && source.employee_id!==row.employeeId){
      valid=false;
      continue;
    }
    pairs.add(pair);
    assigned.set(row.sourceLineId,(assigned.get(row.sourceLineId)||0)+cents);
    employeeTotals.set(row.employeeId,(employeeTotals.get(row.employeeId)||0)+cents);
  }
  const overpaid=[...employeeTotals].filter(([id,cents])=>cents>toCents(payslips.get(id).net_pay)).map(([id])=>payslips.get(id));
  return {assigned,overpaid,valid:valid&&!overpaid.length&&sources.every(source=>assigned.get(source.line_id)===toCents(source.amount))};
}

export default function PayrollSourceMatches({sources,rows,lines,review,onChange,disabled}){
  const change=(index,values)=>onChange(rows.map((row,i)=>index===i?{...row,...values}:row));
  const total=sources.reduce((sum,source)=>sum+toCents(source.amount),0)/100;
  return <details className="rounded-xl border bg-white p-4 text-sm">
    <summary className="cursor-pointer py-1 font-semibold">{ui('Match earlier salary payments')} · {money(total)}</summary>
    <div className="mt-3 space-y-3">
    <p className="text-xs text-muted-foreground">{ui('Choose who received each payment. Approval counts it toward that employee’s pay and keeps the original cash entry.')}</p>
    {sources.map(source=>{
      const entries=rows.map((row,i)=>({row,i})).filter(({row})=>row.sourceLineId===source.line_id);
      const remaining=Number(source.amount)-(review.assigned.get(source.line_id)||0)/100;
      return <fieldset key={source.line_id} disabled={disabled} className="min-w-0 rounded-lg border p-3">
        <legend className="px-1 font-semibold"><a href={'/accounting/journals/'+encodeURIComponent(source.journal_id)} target="_blank" rel="noreferrer" className="text-primary underline">{source.journal_number}</a> · {formatDate(source.date)} · {money(source.amount)}</legend>
        {source.description&&<p className="mb-2 break-words text-xs text-muted-foreground">{source.description}</p>}
        {entries.map(({row,i},n)=><div key={i} className="mb-2 grid min-w-0 items-end gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
          <label className="min-w-0 text-xs">{ui('Employee')}<select aria-label={ui('Employee for {0}, allocation {1}',source.journal_number,n+1)} className="mt-1 h-11 w-full rounded-md border bg-white px-2" disabled={!!source.employee_id} value={row.employeeId} onChange={event=>change(i,{employeeId:event.target.value})}>
            <option value="">{ui('Choose an employee')}</option>{lines.map(line=><option key={line.employee_id} value={line.employee_id} disabled={entries.some(({row:other,i:j})=>i!==j&&other.employeeId===line.employee_id)}>{line.employee_current_name||line.employee_name}</option>)}</select></label>
          <label className="min-w-0 text-xs">{ui('Amount (XAF)')}<Input aria-label={ui('Amount for {0}, allocation {1}',source.journal_number,n+1)} type="number" inputMode="decimal" min="0.01" step="0.01" max={source.amount} value={row.amount} onChange={event=>change(i,{amount:event.target.value})}/></label>
          {entries.length>1&&<Button type="button" variant="ghost" size="sm" onClick={()=>onChange(rows.filter((_,j)=>i!==j))}>{ui('Remove')}</Button>}
        </div>)}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={remaining===0?'text-xs text-green-800':'text-xs font-semibold'}>{ui('Amount left to match')} · {money(remaining)}</span>
          {!source.employee_id&&entries.length<lines.length&&rows.length<300&&<Button type="button" variant="outline" size="sm" onClick={()=>onChange([...rows,{sourceLineId:source.line_id,employeeId:'',amount:remaining>0?String(Math.round(remaining*100)/100):''}])}>{ui('Split payment')}</Button>}
        </div>
      </fieldset>;
    })}
    {!!review.overpaid.length&&<p role="alert" className="text-xs text-destructive">{ui('Matched payments exceed net pay for {0}.',review.overpaid.map(line=>line.employee_current_name||line.employee_name).join(', '))}</p>}
    </div>
  </details>;
}
