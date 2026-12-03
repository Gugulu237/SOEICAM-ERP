import React,{useRef,useState} from 'react';
import {ui,uiMessage} from '@/lib/i18n';
import {formatAccountingXAF,formatDate} from '@/lib/formatters';
import {prepaidInstallments} from '@/lib/prepaid-expense-schedule';
import {recurringExpenseRequest} from '@/lib/recurring-expense-client';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogFooter} from '@/components/ui/dialog';

function AccountSelect({label,value,onChange,options,optional}) {
  return <label className="block min-w-0 text-sm">{ui(label)}
    <select required={!optional} value={value} onChange={event=>onChange(event.target.value)} aria-label={ui(label)} className="mt-1 min-h-11 w-full min-w-0 rounded-md border bg-white px-2">
      <option value="">{ui(optional?'Use the Prepaid Expenses account':'Choose...')}</option>
      {options.map(option=><option key={option.id} value={option.id}>{option.account_number?option.account_number+' · ':''}{option.name}</option>)}
    </select>
  </label>;
}

export default function PrepaidExpenseDialog({data,onClose,onDone}) {
  const accounts=(data.accounts||[]).filter(account=>account.is_active!==false&&!account.payroll_managed&&(!account.currency||account.currency==='XAF'));
  const prepaidAccounts=data.prepaid_accounts||[];
  const [form,setForm]=useState({accountId:'',supplierId:'',payableAccountId:data.default_payable_account_id||'',prepaidAccountId:prepaidAccounts.length===1?prepaidAccounts[0].id:'',
    treasuryAccountId:'',paymentDate:'',reference:'',startMonth:'',months:'12',total:''});
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const inFlight=useRef(false),requestKey=useRef(crypto.randomUUID());
  const set=(key,value)=>setForm(current=>({...current,[key]:value}));
  let installments=[];
  if(form.startMonth&&form.months&&form.total) {
    try { installments=prepaidInstallments(form.startMonth,Number(form.months),Number(form.total)); }
    catch { /* Native input constraints keep an incomplete draft editable. */ }
  }
  const valid=!!(installments.length&&form.accountId&&form.supplierId&&form.payableAccountId&&form.treasuryAccountId&&(form.prepaidAccountId||prepaidAccounts.length<=1)&&
    form.paymentDate&&form.paymentDate<=data.date&&form.startMonth>=form.paymentDate.slice(0,7)&&form.reference.trim());
  async function submit(event) {
    event.preventDefault();
    if(!valid||inFlight.current)return;
    inFlight.current=true;setBusy(true);setError('');
    try {
      await recurringExpenseRequest({action:'prepay',...form,months:Number(form.months),total:Number(form.total),
        reference:form.reference.trim(),requestKey:requestKey.current});
      onDone();
    } catch(e) { setError(e.message); }
    finally { inFlight.current=false;setBusy(false); }
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!inFlight.current)onClose();}}><DialogContent className="w-[calc(100%-1rem)] max-w-xl max-h-[92dvh] overflow-y-auto p-4 sm:p-6">
    <DialogHeader><DialogTitle>{ui('Record prepaid expense')}</DialogTitle></DialogHeader>
    <form onSubmit={submit}><fieldset disabled={busy} className="min-w-0 space-y-4">
      <p className="text-sm text-muted-foreground">{ui('For a payment made in advance, such as annual vehicle insurance. Use this form only if the payment has not yet been entered in the ERP.')}</p>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <AccountSelect label="Expense account" value={form.accountId} onChange={v=>set('accountId',v)} options={accounts}/>
        <AccountSelect label="Payee" value={form.supplierId} onChange={v=>set('supplierId',v)} options={data.suppliers||[]}/>
        <label className="min-w-0 text-sm">{ui('Total paid upfront (XAF)')}<Input type="number" inputMode="numeric" min="1" max="1000000000000" step="1" required placeholder="85000" value={form.total} onChange={e=>set('total',e.target.value)}/></label>
        <label className="min-w-0 text-sm">{ui('Payment date')}<Input type="date" required max={data.date} value={form.paymentDate} onChange={e=>set('paymentDate',e.target.value)}/></label>
        <AccountSelect label="Pay from" value={form.treasuryAccountId} onChange={v=>set('treasuryAccountId',v)} options={data.treasury||[]}/>
        <label className="min-w-0 text-sm">{ui('Payment reference')}<Input required maxLength={200} value={form.reference} onChange={e=>set('reference',e.target.value)}/></label>
        <label className="min-w-0 text-sm">{ui('First coverage month')}<Input type="month" required min={form.paymentDate.slice(0,7)||undefined} value={form.startMonth} onChange={e=>set('startMonth',e.target.value)}/></label>
        <label className="min-w-0 text-sm">{ui('Coverage term (months)')}<Input type="number" inputMode="numeric" min="1" max="120" step="1" required value={form.months} onChange={e=>set('months',e.target.value)}/></label>
        <AccountSelect label="Prepaid asset account" optional={prepaidAccounts.length<=1} value={form.prepaidAccountId} onChange={v=>set('prepaidAccountId',v)} options={prepaidAccounts}/>
        <AccountSelect label="Payable counterpart" value={form.payableAccountId} onChange={v=>set('payableAccountId',v)} options={data.payable_accounts||[]}/>
      </div>
      {!!installments.length&&<section aria-label={ui('Coverage preview')} className="space-y-2 rounded-xl bg-secondary p-3 text-sm">
        <p className="font-semibold">{ui('One payment of {0}',formatAccountingXAF(form.total))}</p>
        <p>{ui('The payment settles one bill. Each month-end, the ERP transfers the scheduled amount from Prepaid Expenses to the expense account.')}</p>
        <p className="text-xs text-muted-foreground">{formatDate(form.startMonth+'-01T12:00:00')} – {formatDate(installments.at(-1).date+'T12:00:00')}</p>
        <details><summary className="min-h-9 cursor-pointer py-2 font-medium">{ui('Monthly expense schedule')} · {installments.length}</summary>
          <ol className="max-h-44 divide-y overflow-y-auto">{installments.map(line=><li key={line.period} className="flex items-baseline justify-between gap-2 py-1"><span>{formatDate(line.date+'T12:00:00')}</span><strong>{formatAccountingXAF(line.amount)}</strong></li>)}</ol>
        </details>
      </section>}
      {error&&<p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}
      <DialogFooter className="gap-2"><Button type="button" variant="outline" onClick={onClose}>{ui('Cancel')}</Button>
        <Button type="submit" disabled={!valid||busy}>{ui(busy?'Saving...':'Record upfront payment')}</Button>
      </DialogFooter>
    </fieldset></form>
  </DialogContent></Dialog>;
}
