import React,{useEffect,useState} from 'react';
import {ui,uiMessage} from '@/lib/i18n';
import {recurringExpenseRequest} from '@/lib/recurring-expense-client';
import {businessDate} from '@/lib/business-date';
import {formatAccountingXAF,formatDate} from '@/lib/formatters';
import {recurringDueDate} from '@/lib/recurring-expense-schedule';
import {monthEnd,shiftMonth} from '@/lib/asset-schedule';
import {Input} from '@/components/ui/input';
import {Switch} from '@/components/ui/switch';
import {useCurrentUser} from '@/hooks/useCurrentUser';

export function initialRecurringSettings(schedule){
  const latest=schedule?.versions?.at(-1),minimum=schedule?shiftMonth(businessDate().slice(0,7),1):businessDate().slice(0,7);
  return {enabled:latest?.enabled||false,auto_accrue:latest?.auto_accrue===true,amount:latest?.amount||'',supplier_id:latest?.supplier_id||'',payable_account_id:latest?.payable_account_id||'',due_day:latest?.due_day||1,effective_month:latest?.effective_month>minimum?latest.effective_month:minimum};
}
export default function RecurringExpenseSettings({value,onChange,existing,disabled,resources,canManage,payrollManaged=false,creatingSchedule=false}){
  const {isAdmin}=useCurrentUser(),[suppliers,setSuppliers]=useState([]),[payables,setPayables]=useState([]),[error,setError]=useState('');
  useEffect(()=>{if(resources){setSuppliers(resources.suppliers||[]);setPayables(resources.payable_accounts||[]);return;}if(!value.enabled)return;let alive=true;recurringExpenseRequest().then(data=>{if(alive){setSuppliers(data.suppliers||[]);setPayables(data.payable_accounts||[]);}}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[value.enabled,resources]);
  const set=(key,val)=>onChange({...value,[key]:val});
  const today=resources?.date||businessDate(),currentMonth=today.slice(0,7),minimumMonth=existing?shiftMonth(currentMonth,1):undefined,maximumMonth=shiftMonth(currentMonth,120);
  const day=Number(value.due_day),month=value.effective_month||'';
  const validMonth=/^\d{4}-(0[1-9]|1[0-2])$/.test(month)&&(!minimumMonth||month>=minimumMonth)&&month<=maximumMonth;
  const firstDate=value.effective_date||(validMonth?(month===currentMonth?today:month+'-01'):'');
  function selectMonth(next) {
    const updated={...value,effective_month:next};
    delete updated.effective_date;
    onChange(updated);
  }
  const dueDate=value.enabled&&validMonth&&Number.isInteger(day)&&day>=1&&day<=31?recurringDueDate(month,day):'';
  return <fieldset disabled={disabled||!(canManage??isAdmin)} className="min-w-0 space-y-3 rounded-xl border p-3">
    <legend className="px-1 text-sm font-semibold">{ui('Monthly recurring expense')}</legend>
    {!creatingSchedule&&<label className="flex items-center justify-between gap-3 text-sm"><span>{ui('Create a charge every month')}</span><Switch aria-label={ui('Create a charge every month')} disabled={payrollManaged&&!value.enabled} checked={value.enabled} onCheckedChange={v=>set('enabled',v)}/></label>}
    {payrollManaged&&<p className="text-xs text-slate-600">{ui('Salary expenses are managed in Payroll. Pause this schedule to avoid duplicate recognition.')} <a href="/payroll" className="underline">{ui('Open Payroll')}</a></p>}
    {(value.enabled||existing)&&<>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        {value.enabled&&<>
          <label className="min-w-0 text-xs">{ui('Monthly amount (XAF)')}<Input className="mt-1" type="number" inputMode="decimal" min="0.01" max="1000000000000" step="0.01" required value={value.amount} onChange={e=>set('amount',e.target.value)}/></label>
          <label className="min-w-0 text-xs">{ui('Supplier / landlord')}<select className="mt-1 h-11 w-full min-w-0 rounded-md border bg-white px-2 text-sm" required aria-label={ui('Supplier / landlord')} value={value.supplier_id} onChange={e=>set('supplier_id',e.target.value)}><option value="">{ui('Choose...')}</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="min-w-0 text-xs sm:col-span-2">{ui('Payable counterpart')}<select required className="mt-1 h-11 w-full min-w-0 rounded-md border bg-white px-2 text-sm" aria-label={ui('Payable counterpart')} value={value.payable_account_id||''} onChange={e=>set('payable_account_id',e.target.value)}><option value="">{ui('Choose...')}</option>{payables.map(account=><option key={account.id} value={account.id}>{account.account_number} · {account.name}</option>)}</select></label>
          <label className="min-w-0 text-xs">{ui('Due day each month')}<Input className="mt-1" type="number" inputMode="numeric" required min="1" max="31" step="1" value={value.due_day} onChange={e=>set('due_day',e.target.value)}/></label>
        </>}
        <label className="min-w-0 text-xs">{ui(existing?'Change from month':'First expense month')}<Input className="mt-1 w-full min-w-0" type="month" required min={minimumMonth} max={maximumMonth} value={value.effective_month} onChange={e=>selectMonth(e.target.value)}/></label>
        {!existing&&value.enabled&&validMonth&&<label className="min-w-0 text-xs">{ui('First expense date')}<Input className="mt-1 w-full min-w-0" type="date" required min={month+'-01'} max={monthEnd(month)} value={firstDate} onChange={e=>set('effective_date',e.target.value)}/></label>}
      </div>
      {value.enabled&&!payrollManaged&&<label className="flex min-h-11 items-center justify-between gap-3 text-sm"><span>{ui('Automatically accrue the monthly expense')}</span><Switch aria-label={ui('Automatically accrue the monthly expense')} checked={value.auto_accrue===true} onCheckedChange={v=>set('auto_accrue',v)}/></label>}
      {value.enabled&&value.auto_accrue&&<p className="text-xs text-slate-600">{ui('On the first expense date and then on the first of each month, the ERP records the expense and the amount owed to the payee. Record payments separately.')}</p>}
      {dueDate&&Number(value.amount)>0&&<p role="status" className="rounded-lg bg-secondary p-3 text-sm font-medium">{ui('First charge under these terms: {0}, due {1}.',formatAccountingXAF(value.amount),formatDate(dueDate+'T12:00:00'))}</p>}
      {!existing&&value.enabled&&validMonth&&month<currentMonth&&<p className="text-xs text-slate-600">{ui('Start in the first month you still need to record. If the rent is already in Payables or opening balances, settle the existing bill.')}</p>}
      {(existing||!value.auto_accrue)&&<p className="text-xs text-slate-500">{ui(existing?'Changes apply to future months. Existing charges and debts remain unchanged.':'Each month appears for review. Choose Pay now or Accrue to recognize the expense once.')}</p>}
      {value.enabled&&<p className="text-xs text-slate-500">{ui('Use the fixed monthly charge, excluding loan principal. No recoverable VAT is calculated automatically.')}</p>}
    </>}
    {error&&<p role="alert" className="text-xs text-red-700">{uiMessage(error)}</p>}
  </fieldset>;
}
