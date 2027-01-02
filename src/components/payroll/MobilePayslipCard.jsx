import React from 'react';
import { ChevronRight } from 'lucide-react';
import { ui,getLocale } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
const money=value=>new Intl.NumberFormat(getLocale(),{maximumFractionDigits:2}).format(Number(value||0))+' XAF';
export default function MobilePayslipCard({line,posted,editable,canPay,disabled,onOpen,onPay}) {
  const name=line.employee_current_name||line.employee_name||ui('Employee');
  const base=Number(line.requested_base_salary??line.base_salary??0),difference=Number(line.net_pay||0)-base;
  const reviewStatus = line.payroll_reviewed_by ? 'Reviewed' : 'Review required';
  const paymentStatus = Number(line.net_pay) === 0 ? 'No amount due' : Number(line.outstanding_amount) === 0
    ? 'Paid' : Number(line.amount_paid) > 0 ? 'Partly paid' : 'Awaiting payment';
  return <article className="min-w-0 space-y-2 rounded-xl border bg-white p-3">
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,auto)] items-start gap-2">
      <div className="min-w-0">
        <h3 className="break-words text-sm font-bold text-slate-900">{name}</h3>
        {line.employee_role_label&&<p className="mt-0.5 break-words text-xs text-slate-600">{ui(line.employee_role_label)}</p>}
      </div>
      <div className="text-right">
        <p className="text-xs text-slate-600">{ui(posted?'Net payable':'Estimated net pay')}</p>
        <strong className="block break-words text-sm tabular-nums text-slate-900">{money(line.net_pay)}</strong>
      </div>
    </div>
    <div className="flex flex-wrap justify-between gap-2 text-xs">
      <span className="text-slate-600">{ui('Base')} <span className="tabular-nums">{money(base)}</span></span>
      <span className="font-semibold text-slate-800">{ui(posted?paymentStatus:reviewStatus)}</span>
    </div>
    {(difference!==0||line.adjustment_reason)&&<p className="break-words border-l-2 border-slate-300 pl-2 text-xs text-slate-700"><strong>{difference>0?'+':''}{money(difference)}</strong> · {line.adjustment_reason||ui('Net change from requested base')}</p>}
    {posted&&<dl className="grid grid-cols-2 gap-2 border-t pt-2 text-xs">
      <div><dt className="text-slate-600">{ui('Already paid')}</dt><dd className="font-semibold tabular-nums">{money(line.amount_paid)}</dd></div>
      <div><dt className="text-slate-600">{ui('Still payable')}</dt><dd className="font-semibold tabular-nums">{money(line.outstanding_amount)}</dd></div>
    </dl>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" className="min-h-11 flex-1" disabled={disabled} onClick={onOpen}>{ui(editable?'Review payslip':'View payslip')}<ChevronRight size={15} aria-hidden="true"/></Button>
      {canPay&&Number(line.outstanding_amount)>0&&<Button size="sm" className="min-h-11 flex-1" disabled={disabled} onClick={onPay}>{ui('Pay salary')}</Button>}
    </div>
  </article>;
}
