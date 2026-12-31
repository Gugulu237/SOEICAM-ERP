import React from 'react';
import {ui} from '@/lib/i18n';
import {formatDate,formatAccountingXAF as money} from '@/lib/formatters';
import {Button} from '@/components/ui/button';

const statusLabels={all:'All employees',unpaid:'Unpaid',partially_paid:'Partly paid',paid:'Paid',no_amount:'No amount due'};
export function salaryStatus(line){
  if(Number(line.net_pay)===0)return 'no_amount';
  if(Number(line.outstanding_amount)===0)return 'paid';
  return Number(line.amount_paid)>0?'partially_paid':'unpaid';
}

export function salaryPaymentRows(lines,payments) {
  const historical=lines.flatMap(line=>(line.prior_salary_payments||[]).map(payment=>({
    id:JSON.stringify([line.id,payment.source_line_id]),payroll_line_id:line.id,party_name:line.employee_current_name||line.employee_name,
    payment_date:payment.date,amount:payment.amount,prior_journal_id:payment.journal_id,reference:payment.journal_number,
  })));
  return [...payments,...historical].sort((a,b)=>String(b.payment_date).localeCompare(String(a.payment_date))||String(b.posted_at||'').localeCompare(String(a.posted_at||'')));
}

export default function PayrollSettlementPanel({lines,filter,onFilter,payments,selectedId,onSelect,onPay,canPay,disabled}) {
  const counts={all:lines.length,paid:0,partially_paid:0,unpaid:0,no_amount:0};
  for(const line of lines)counts[salaryStatus(line)]++;
  const visible=filter==='all'?lines:lines.filter(line=>salaryStatus(line)===filter);
  const selected=visible.find(line=>line.id===selectedId);
  const installments=selected?payments.filter(payment=>payment.payroll_line_id===selected.id):[];
  return <section data-payroll-installments className="space-y-3 rounded-[22px] border bg-white p-4">
    <h2 className="font-semibold">{ui('Employee salary payments')}</h2>
    <div role="group" aria-label={ui('Payment status')} className="flex flex-wrap gap-1.5">
      {Object.entries(statusLabels).filter(([key])=>key!=='no_amount'||counts[key]||filter===key).map(([key,label])=>
        <Button key={key} type="button" variant={filter===key?'default':'outline'} size="sm" className="min-h-11 gap-2" aria-pressed={filter===key} disabled={disabled} onClick={()=>onFilter(key)}>{ui(label)} <span className="tabular-nums">{counts[key]}</span></Button>)}
    </div>
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end"><label className="min-w-0 flex-1 space-y-1 text-xs font-semibold"><span>{ui('Employee settlement')}</span><select aria-label={ui('Employee settlement')} value={selected?.id||''} onChange={event=>onSelect(event.target.value)} disabled={disabled||!visible.length} className="h-12 w-full rounded-xl border bg-white px-3 text-sm"><option value="">{ui('Choose an employee')}</option>{visible.map(line=><option key={line.id} value={line.id}>{line.employee_current_name||line.employee_name} · {ui(statusLabels[salaryStatus(line)])} · {money(line.outstanding_amount)}</option>)}</select></label>{canPay&&<Button className="min-h-12" disabled={disabled||!selected||Number(selected.outstanding_amount)<=0} onClick={()=>onPay(selected)}>{ui('Pay selected')}</Button>}</div>
    {selected&&<>
      <dl className="grid grid-cols-3 gap-3 rounded-xl bg-secondary p-3 text-xs">{[['Approved net',selected.net_pay],['Already paid',selected.amount_paid],['Still payable',selected.outstanding_amount]].map(([label,value])=><div key={label} className="min-w-0"><dt className="text-muted-foreground">{ui(label)}</dt><dd className="mt-1 break-words font-semibold tabular-nums">{money(value)}</dd></div>)}</dl>
      <div className="space-y-2"><h3 className="text-xs font-semibold">{ui('Recorded installments')}</h3>
        {installments.map(payment=><div key={payment.id} className="flex items-start justify-between gap-3 rounded-xl border p-3 text-xs"><div className="min-w-0"><strong className="block">{formatDate(payment.payment_date)} · {payment.prior_journal_id?ui('Earlier salary payment'):payment.treasury_account_name}</strong><p className="mt-1 break-words text-muted-foreground">{payment.prior_journal_id?<a href={'/accounting/journals/'+encodeURIComponent(payment.prior_journal_id)} className="underline">{payment.reference}</a>:[payment.reference,payment.payment_number].filter(Boolean).join(' · ')}</p></div><strong className="shrink-0 tabular-nums">{money(payment.amount)}</strong></div>)}
        {!installments.length&&<p className="text-xs text-muted-foreground">{ui(Number(selected.amount_paid)>0?'No records found':'No salary installments recorded for this employee in this run.')}</p>}
      </div>
    </>}
  </section>;
}
