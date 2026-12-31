import React,{useRef,useState} from 'react';
import {ui,uiMessage} from '@/lib/i18n';
import {formatXAF} from '@/lib/formatters';
import {recurringExpenseRequest} from '@/lib/recurring-expense-client';
import RecurringExpenseSettings,{initialRecurringSettings} from './RecurringExpenseSettings';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogFooter} from '@/components/ui/dialog';
import {House,Wifi} from 'lucide-react';

const commonExpenses=[
 {label:'House rent',icon:House,accountNumber:'6300',names:/^(?:house rent|rent|monthly rent|rent expense|loyer|loyers|loyer mensuel)$/i},
 {label:'Internet bill',icon:Wifi,accountNumber:'8190',names:/^(?:internet|internet bill|internet bills|internet expense|internet subscription|abonnement internet|frais internet|facture internet)$/i},
];

export default function RecurringScheduleDialog({data,account,onClose,onDone,onRefresh,onEdit,onPrepaid}){
 const [accountId,setAccountId]=useState(account?.id||''),[newName,setNewName]=useState(''),[newNumber,setNewNumber]=useState('');
 const [existingMatch,setExistingMatch]=useState(null);
 const [settings,setSettings]=useState(()=>{
   const initial=initialRecurringSettings(account?.recurring_expense);
   return {...initial,enabled:account?.recurring_expense?.versions?.at(-1)?.enabled??true,payable_account_id:initial.payable_account_id||data.default_payable_account_id||''};
 });
 const [busy,setBusy]=useState(false),[error,setError]=useState('');const flight=useRef(false),requestKey=useRef(crypto.randomUUID());
 const selected=account||(data.accounts||[]).find(row=>row.id===accountId),creating=accountId==='__new__';
 const accounts=(data.accounts||[]).filter(row=>row.id===account?.id||row.is_active!==false&&(!row.currency||row.currency==='XAF'));
 const validAccount=creating?newName.trim()&&newNumber.trim():selected&&(account||!selected.recurring_expense);
 const valid=validAccount&&(!selected?.payroll_managed||!settings.enabled)&&settings.effective_month&&(settings.enabled?Number(settings.amount)>0&&settings.supplier_id&&settings.payable_account_id:!!account?.recurring_expense);
 const choose=value=>{setAccountId(value);setError('');setExistingMatch(null);};
 function chooseCommonExpense(preset){
   const chartMatches=accounts.filter(row=>!row.payroll_managed&&row.account_number===preset.accountNumber);
   const matches=chartMatches.length?chartMatches:accounts.filter(row=>!row.payroll_managed&&preset.names.test(row.name?.trim()));
   setSettings(previous=>({...previous,auto_accrue:preset.label==='House rent'}));
   setNewName(ui(preset.label));
   setNewNumber('');
   choose(matches.length===0?'__new__':matches.length===1&&!matches[0].recurring_expense?matches[0].id:'');
   if(matches.length===1&&matches[0].recurring_expense)setExistingMatch(matches[0]);
 }
 async function save(event){event.preventDefault();if(flight.current||!valid)return;flight.current=true;setBusy(true);setError('');try{await recurringExpenseRequest({action:'configure',requestKey:requestKey.current,...(creating?{newAccount:{name:newName.trim(),account_number:newNumber.trim()}}:{accountId:selected.id}),expectedRevision:Number(selected?.recurring_expense?.revision||0),settings});onDone();}catch(e){setError(e.message);}finally{flight.current=false;setBusy(false);}}
 return <Dialog open onOpenChange={value=>{if(!value&&!flight.current)onClose();}}><DialogContent className="max-h-[92dvh] max-w-xl overflow-y-auto"><DialogHeader><DialogTitle>{ui(account?'Edit recurring expense':'New recurring expense')}</DialogTitle></DialogHeader><form onSubmit={save} className="space-y-4"><fieldset disabled={busy} className="space-y-4">
  {!account&&<div className="flex flex-wrap gap-2">{commonExpenses.map(preset=><Button key={preset.label} aria-label={ui(preset.label)} type="button" variant="outline" className="min-h-11 gap-2" onClick={()=>chooseCommonExpense(preset)}><preset.icon size={16} aria-hidden="true"/>{ui(preset.label)}</Button>)}{data.can_manage&&<a href="/payroll" className="inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium text-primary hover:bg-secondary">{ui('Monthly payroll')}</a>}</div>}
  {!account&&onPrepaid&&<Button type="button" variant="link" className="min-h-10 whitespace-normal px-0 text-left" onClick={onPrepaid}>{ui('Paid several months in advance? Record a prepaid expense')}</Button>}
  {existingMatch&&<div className="rounded-lg border p-3 text-sm"><p>{ui('A monthly schedule already exists for {0}.',existingMatch.name)}</p><Button type="button" variant="link" className="px-0" onClick={()=>onEdit(existingMatch)}>{ui('Edit recurring expense')}</Button></div>}
  <label className="block text-sm">{ui('Expense account')}<select aria-label={ui('Expense account')} required disabled={!!account} className="mt-1 min-h-11 w-full rounded-md border bg-white px-2" value={accountId} onChange={event=>choose(event.target.value)}><option value="">{ui('Choose...')}</option>{accounts.map(row=><option key={row.id} value={row.id} disabled={!account&&(row.payroll_managed||!!row.recurring_expense)}>{row.account_number} · {row.name}{!account&&row.recurring_expense?' · '+ui('Scheduled'):''}</option>)}{!account&&<option value="__new__">{ui('Create a new expense account')}</option>}</select></label>
  {creating&&<div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">{ui('Expense name')}<Input aria-label={ui('Expense name')} required maxLength={200} value={newName} onChange={event=>setNewName(event.target.value)}/></label><label className="text-sm">{ui('Account number')}<Input aria-label={ui('Account number')} required maxLength={40} value={newNumber} onChange={event=>setNewNumber(event.target.value)}/></label></div>}

  <RecurringExpenseSettings value={settings} onChange={setSettings} existing={selected?.recurring_expense} resources={data} canManage={data.can_manage} payrollManaged={selected?.payroll_managed} creatingSchedule={!account} disabled={busy}/>
  <p className="text-xs text-slate-600">{ui('Choose the first month not already included in an opening balance or another bill.')}</p>
  {!settings.auto_accrue&&<p className="text-xs text-slate-600">{ui('Saving a schedule does not post an expense, create a payable or pay cash. Review due charges separately to recognize them.')}</p>}
  <div className="flex flex-wrap items-center gap-3 text-xs"><a className="inline-flex min-h-11 items-center font-semibold text-primary underline" href="/purchases?section=suppliers" target="_blank" rel="noreferrer">{ui('Add or manage payees')}</a><a className="inline-flex min-h-11 items-center font-semibold text-primary underline" href="/accounting?tab=accounts" target="_blank" rel="noreferrer">{ui('Manage payable accounts')}</a><Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRefresh}>{ui('Refresh account and payee choices')}</Button></div>
  {selected?.recurring_expense?.versions?.length>0&&<details className="rounded-xl border p-3"><summary className="cursor-pointer text-sm font-semibold">{ui('Saved schedule versions')}</summary><div className="mt-2 divide-y">{selected.recurring_expense.versions.map((version,index)=><div key={index} className="py-2 text-xs"><strong>{version.effective_month} · {ui(version.enabled?'Active':'Paused')}</strong><p className="mt-1 text-muted-foreground">{formatXAF(version.amount)} · {version.supplier_name} · {ui('Due day each month')} {version.due_day}</p><p className="mt-1 text-muted-foreground">{ui('Payable counterpart')}: {version.payable_account_name||(data.payable_accounts||[]).find(row=>row.id===version.payable_account_id)?.name||ui('Saved payable account')}</p></div>)}</div></details>}
  {error&&<p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}<DialogFooter><Button type="button" variant="outline" onClick={onClose}>{ui('Cancel')}</Button><Button type="submit" disabled={!valid}>{ui(busy?'Saving...':'Save recurring expense')}</Button></DialogFooter>
 </fieldset></form></DialogContent></Dialog>;
}
