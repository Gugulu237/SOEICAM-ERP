import React from 'react';
import {ui} from '@/lib/i18n';
import {formatAccountingXAF,formatDate,formatDateTime} from '@/lib/formatters';
import {fieldCompensation} from '@/lib/field-compensation';

const sourceLabels={daily_report:'Confirmed daily sales report',invoice:'Invoice',field_sale:'Commercial supply',sale_credit:'Sales credit'};

export default function PayrollCommissionSources({line}){
  const earnings=line.sales_earnings;
  if(!Array.isArray(earnings?.sources)){
    return earnings||fieldCompensation({role:line.employee_role})
      ? <p className="text-xs text-slate-500">{ui('Source details were not recorded on this payslip.')}</p> : null;
  }
  return <details className="rounded-lg border bg-white p-3 text-sm">
    <summary className="cursor-pointer font-medium">{ui('Bonus calculation details')}</summary>
    <p className="mt-3 font-medium tabular-nums">{ui('{0} × {1}% = {2}',formatAccountingXAF(Math.max(0,earnings.eligible_sales)),earnings.commission_rate_percent,formatAccountingXAF(earnings.commission))}</p>
    {earnings.eligible_sales<0&&<p className="mt-1 text-xs">{ui('The net commission basis is below zero. No sales bonus is payable for this month.')}</p>}
    {earnings.sources.length ? <ul className="mt-2 divide-y">
      {earnings.sources.map(source=><li key={source.source_key} className="grid gap-1 py-3 sm:grid-cols-[1fr_auto]">
        <div className="min-w-0 break-words"><strong>{ui(sourceLabels[source.type])}</strong> · {source.reference}
          <p className="text-xs">{formatDate(source.date)} · {source.location_name || source.customer_name || source.location_id || source.customer_id}</p>
          {source.type==='daily_report'&&<p className="text-xs text-slate-600">{ui('Report revision {0}',source.revision)} · {ui('Confirmed by {0}',source.confirmed_by)} · {formatDateTime(source.confirmed_at)}</p>}
          {source.salesperson_id&&<p className="text-xs text-slate-600">{ui('Recorded by')} · {source.salesperson_name || source.salesperson_id}</p>}
          {source.journal_id&&<p className="text-xs text-slate-600">{ui('Journal reference')} · {source.journal_reference || source.journal_id}</p>}
          {source.type==='sale_credit'&&<p className="text-xs text-slate-600">{ui('Original journal')} · {source.original_journal_id} · {formatDate(source.original_date)}</p>}
          {source.vat_journal_id&&<p className="text-xs text-slate-600">{ui('VAT correction journal')} · {source.vat_journal_id}</p>}
        </div>
        <div className="text-xs sm:text-right"><p>{ui('Document amount')} · {formatAccountingXAF(source.document_amount)}</p>
          <p className="font-medium">{ui('Eligible amount')} · {formatAccountingXAF(source.eligible_amount)}</p></div>
      </li>)}
    </ul>:<p className="mt-2 text-xs text-slate-600">{ui('No eligible sales in this payroll period.')}</p>}
  </details>;
}
