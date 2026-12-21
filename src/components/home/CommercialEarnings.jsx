import React from 'react';
import EmployeeEarningsMonth from './EmployeeEarningsMonth';
import {formatAccountingXAF} from '@/lib/formatters';
import {ui} from '@/lib/i18n';

export default function CommercialEarnings({data,onDetails}) {
  return <EmployeeEarningsMonth data={data}>{(earnings,month)=><Earnings earnings={earnings} onDetails={onDetails&&(()=>onDetails(month))}/>}</EmployeeEarningsMonth>;
}

function Earnings({earnings,onDetails}) {
  if (!earnings) return null;
  const figures = [
    [ui('Monthly base salary'), earnings.base_salary],
    [ui('Revenue from customers you acquired'), earnings.eligible_sales],
    [earnings.commission_rate_percent==null?ui('Sales commission'):ui('Sales commission ({0}%)', earnings.commission_rate_percent), earnings.commission],
    [ui(earnings.finalized?'Finalized gross pay':'Estimated monthly salary'), earnings.estimated_total ?? (earnings.base_salary!=null&&earnings.commission!=null?earnings.base_salary+earnings.commission:null)],
  ];
  return <section className="rounded-2xl border bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">{ui(earnings.finalized?'Finalized payroll':'Monthly earnings')}</h2>
      {onDetails && <button type="button" className="min-h-11 text-sm font-semibold text-primary" onClick={onDetails}>{ui('View commission details')}</button>}
    </div>
    <p className="mt-1 text-xs text-muted-foreground">{ui('Commissions use eligible net sales after discounts, excluding tax. Reversals reduce totals on their correction date.')}</p>
    <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
      {figures.map(([label,value]) => <div key={label}>
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="mt-1 break-words text-lg font-bold tabular-nums">{value==null?ui('Unavailable'):formatAccountingXAF(value)}</dd>
      </div>)}
    </dl>
    {earnings.finalized&&earnings.sources?.length>0&&<details className="mt-3 border-t pt-3 text-sm"><summary className="cursor-pointer font-semibold">{ui('Sources on finalized payslip')}</summary>
      <ul className="mt-2 space-y-2">{earnings.sources.map(row=><li key={row.source_key}>{row.date} · {row.reference} · {row.customer_name} {row.location_name} · {formatAccountingXAF(row.eligible_amount)}</li>)}</ul></details>}
  </section>;
}
