'use client';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import RentPaymentMatchDialog from '@/components/accounting/RentPaymentMatchDialog';
import RecurringScheduleDialog from '@/components/accounting/RecurringScheduleDialog';
import PrepaidExpenseDialog from '@/components/accounting/PrepaidExpenseDialog';
import PrepaidExpenseRegister from '@/components/accounting/PrepaidExpenseRegister';
import RecurringDueDialog from '@/components/accounting/RecurringDueDialog';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import MobileRecurringCard from '@/components/accounting/mobile/MobileRecurringCard';
import {DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem} from '@/components/ui/dropdown-menu';
import React,{useCallback,useEffect,useRef,useState} from 'react';
import {ui,uiMessage,getLocale} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {useNavigate} from '@/lib/router';
import {businessDate} from '@/lib/business-date';
import {payrollReviewMonth} from '@/lib/payroll-values';
import {formatXAF,formatDate} from '@/lib/formatters';
import {recurringExpenseRequest} from '@/lib/recurring-expense-client';
import PageHeader from '@/components/shared/PageHeader';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogFooter} from '@/components/ui/dialog';
import {CalendarClock,Search,Settings2,RefreshCw,ArrowLeft,MoreHorizontal,Plus,Pencil} from 'lucide-react';

export function ChargeDialog({row,data,onClose,onDone}){
  const [action,setAction]=useState(row.preferredAction||(row.status==='pending'?'accrue':'pay')),[amount,setAmount]=useState(row.balance),[date,setDate]=useState(data.date),[treasury,setTreasury]=useState(''),[reference,setReference]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const running=useRef(false),requestKey=useRef(crypto.randomUUID());
  async function submit(event){
    event.preventDefault();if(running.current)return;running.current=true;setBusy(true);setError('');
    try{
      await recurringExpenseRequest({action,requestKey:requestKey.current,accountId:row.account_id,period:row.period,token:row.token,...(action==='pay'?{amount:Number(amount),date,treasuryAccountId:treasury,reference:reference.trim()}:{})});
      onDone();
    }catch(e){setError(e.message);}finally{running.current=false;setBusy(false);}
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!running.current)onClose();}}><DialogContent className="w-[calc(100%-1rem)] max-w-md max-h-[90dvh] overflow-y-auto p-4 sm:p-6">
    <DialogHeader><DialogTitle className="break-words">{row.account_name}</DialogTitle><p className="text-sm text-slate-500">{row.period} · {row.supplier_name}</p></DialogHeader>
    <form onSubmit={submit} className="min-w-0 space-y-4"><fieldset disabled={busy} className="min-w-0 space-y-4">
      <p className="text-xl font-semibold">{formatXAF(row.balance)}</p>{row.payable_account_name&&<p className="text-xs text-muted-foreground">{ui('Payable counterpart')}: {row.payable_account_name}</p>}
      {row.status==='pending'&&<div className="grid grid-cols-2 gap-2"><Button type="button" variant={action==='accrue'?'default':'outline'} aria-pressed={action==='accrue'} onClick={()=>setAction('accrue')}>{ui('Accrue / pay later')}</Button><Button type="button" variant={action==='pay'?'default':'outline'} aria-pressed={action==='pay'} onClick={()=>setAction('pay')}>{ui('Pay now')}</Button></div>}
      <p className="text-xs text-slate-600">{ui(row.status==='pending'?'The expense is recorded once for this month. Any unpaid amount remains in Accounts Payable.':'This payment clears the payable. The expense will not be charged again.')}</p>
      {action==='pay'&&<>
        <label className="block text-sm">{ui('Pay from')}<select className="mt-1 h-11 w-full min-w-0 rounded-md border bg-white px-2" value={treasury} required onChange={e=>setTreasury(e.target.value)}><option value="">{ui('Choose...')}</option>{data.treasury.map(t=><option key={t.id} value={t.id}>{t.name} — {formatXAF(t.balance)}</option>)}</select></label>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2"><label className="min-w-0 text-sm">{ui('Amount (XAF)')}<Input type="number" inputMode="decimal" required min="0.01" max={row.balance} step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label><label className="min-w-0 text-sm">{ui('Payment date')}<Input className="w-full min-w-0" type="date" required min={row.bill_date} max={data.date} value={date} onChange={e=>setDate(e.target.value)}/></label></div>
        <label className="block text-sm">{ui('Payment reference')}<Input required maxLength={200} value={reference} onChange={e=>setReference(e.target.value)}/></label>
      </>}
      {error&&<p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}
      <DialogFooter className="gap-2"><Button variant="outline" type="button" onClick={onClose}>{ui('Cancel')}</Button><Button type="submit">{ui(busy?'Saving...':action==='pay'?'Confirm payment':'Confirm accrual')}</Button></DialogFooter>
    </fieldset></form>
  </DialogContent></Dialog>;
}

export default function RecurringExpenses(){
  useLocaleRender();const phone=usePhoneLayout();const navigate=useNavigate(),[data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[query,setQuery]=useState(''),[filter,setFilter]=useState(()=>typeof window!=='undefined'&&window.matchMedia?.('(max-width: 639px)').matches?'overview':'pending'),[selected,setSelected]=useState(null),[schedule,setSchedule]=useState(null),[dueOpen,setDueOpen]=useState(false),[notice,setNotice]=useState('');
  const [period,setPeriod]=useState({from:'',to:''}),requestId=useRef(0);
  const [prepaidOpen,setPrepaidOpen]=useState(false),[rentMatchOpen,setRentMatchOpen]=useState(false);
  const load=useCallback(async()=>{
    const request=++requestId.current;
    setLoading(true);setError('');
    try{
      const value=await recurringExpenseRequest(undefined,period);
      if(request===requestId.current)setData(value);
    }catch(e){if(request===requestId.current)setError(e.message);}
    finally{if(request===requestId.current)setLoading(false);}
  },[period]);
  useEffect(()=>{load();let day=businessDate();const check=()=>{const current=businessDate();if(current!==day){day=current;load();}};const timer=setInterval(check,60000);window.addEventListener('focus',check);return()=>{requestId.current++;clearInterval(timer);window.removeEventListener('focus',check);};},[load]);
  function changePeriod(range){
    if(range.from===period.from&&range.to===period.to)return;
    requestId.current++;setData(null);setLoading(true);setPeriod(range);
    if((range.from||range.to)&&filter==='overview')setFilter('all');
  }
  const boundedPeriod=!!(period.from||period.to);
  const currentMonth=(data?.date||businessDate()).slice(0,7);
  const payrollMonth=period.from && period.to && period.from.slice(0,7)===period.to.slice(0,7)?period.from.slice(0,7):payrollReviewMonth(data?.date||businessDate());
  const summaryRows=(data?.rows||[]).filter(row=>(!row.payroll_managed||row.bill_id)&&(boundedPeriod||row.period===currentMonth));
  const rows=(data?.rows||[]).filter(r=>(filter==='all'||filter==='overview'&&(r.period===data?.date?.slice(0,7)||r.balance>0)||filter==='pending'&&r.status==='pending'||filter==='unpaid'&&['open','partially_paid','overdue'].includes(r.status)&&r.balance>0)&&[r.account_name,r.supplier_name,r.period].join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const setupTools = <>
    {data&&<section className="space-y-3 rounded-xl border bg-white p-4"><h2 className="font-semibold">{ui('Expense and payable balances')}</h2><p className="text-xs text-muted-foreground">{ui('Scheduled charges are not liabilities until recognized. Payments reduce the recognized payable without recording the expense again.')}</p><div className="divide-y">{(data.summaries||[]).map(summary=><article key={summary.id} className="py-3"><div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-sm font-semibold">{summary.account_number} · {summary.account_name}</h3><span className="text-xs text-muted-foreground">{summary.supplier_name}</span></div>{summary.payable_account_name&&<p className="mt-1 text-xs text-muted-foreground">{ui('Payable counterpart')}: {summary.payable_account_name}</p>}<dl className="mt-2 grid grid-cols-3 gap-2 text-xs">{[['Scheduled / unrecognized',summary.pending_total],['Accrued / unpaid',summary.accrued_unpaid_total],['Paid',summary.paid_total]].map(([label,value])=><div key={label}><dt className="text-muted-foreground">{ui(label)}</dt><dd className="mt-1 break-words font-semibold tabular-nums">{formatXAF(value)}</dd></div>)}</dl></article>)}{!data.summaries?.length&&<p className="py-2 text-sm text-muted-foreground">{ui('No recurring expenses have been configured.')}</p>}</div></section>}
    {data&&<section className="space-y-3"><h2 className="text-sm font-semibold">{ui('Monthly schedules')}</h2><div className="grid gap-3 md:grid-cols-2">{data.accounts?.filter(account=>account.recurring_expense).map(account=>{const latest=account.recurring_expense.versions?.at(-1);return <article key={account.id} className="rounded-xl border bg-white p-3"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="text-sm font-semibold">{account.account_number} · {account.name}</h3><p className="mt-1 break-words text-xs text-muted-foreground">{formatXAF(latest?.amount)} {ui('/ month')} · {latest?.supplier_name} · {ui(latest?.enabled?'Active':'Paused')}</p><p className="mt-1 text-xs text-muted-foreground">{ui('Effective from')} {latest?.effective_month} · {ui('Due day each month')} {latest?.due_day}</p>{latest?.enabled&&latest.auto_accrue&&<p className="mt-1 text-xs font-medium">{ui('Automatic monthly accrual')}</p>}{account.payroll_managed&&<p className="mt-2 text-xs text-muted-foreground">{ui('Salaries are managed in Payroll.')} <a className="underline" href="/payroll">{ui('Open Payroll')}</a></p>}</div>{data.can_manage&&<Button variant="outline" size="sm" className="min-h-11 shrink-0 gap-1" aria-label={ui('Edit recurring expense {0}',account.name)} onClick={()=>setSchedule(account)}><Pencil size={15}/>{ui('Edit')}</Button>}</div></article>;})}</div></section>}
  </>;
  return <main data-sleek-recurring className="min-w-0 space-y-4">
    {phone?<header className="flex items-center gap-3"><Button size="icon" variant="outline" className="h-12 w-12 shrink-0 rounded-xl" aria-label={ui('Accounting')} onClick={()=>navigate('/accounting')}><ArrowLeft size={20}/></Button><div className="min-w-0 flex-1"><h1 className="text-xl font-bold">{ui('Recurring expenses')}</h1><p className="mt-1 text-xs text-muted-foreground">{ui('Rent, subscriptions and interest')} · {new Date((data?.date||businessDate())+'T12:00:00').toLocaleDateString(getLocale(),{month:'long',year:'numeric'})}</p></div><DropdownMenu><DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label={ui('Recurring expense tools')}><MoreHorizontal size={20}/></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem disabled={loading} onSelect={load}>{ui('Refresh')}</DropdownMenuItem>{data?.can_manage&&<DropdownMenuItem onSelect={()=>navigate('/accounting?tab=accounts')}>{ui('Expense accounts')}</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></header>:<>    <PageHeader title={ui('Recurring expenses')} actions={<div className="flex flex-wrap gap-2"><Button variant="outline" onClick={load} disabled={loading} aria-label={ui('Refresh')}><RefreshCw size={16}/></Button>{data?.can_manage&&<Button variant="outline" onClick={()=>navigate('/accounting?tab=accounts')}><Settings2 size={16} className="mr-2"/>{ui('Expense accounts')}</Button>}</div>}/></>}

    {notice&&<p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    {data?.can_manage&&<div className="flex flex-wrap gap-2">
      <Button className="min-h-12 gap-2" onClick={()=>setSchedule({})}><Plus size={17}/>{ui('New recurring expense')}</Button>
      <Button variant="outline" className="min-h-12" onClick={()=>setRentMatchOpen(true)}>{ui('Match a recorded rent payment')}</Button>
      <Button asChild variant="outline" className="min-h-12"><a href={'/payroll?month='+payrollMonth}>{ui('Monthly payroll')}</a></Button>
      <Button className="min-h-12" variant="outline" onClick={()=>setPrepaidOpen(true)}>{ui('Record prepaid expense')}</Button>
      <Button className="min-h-12" variant="outline" disabled={!data.due_pending_count} onClick={()=>setDueOpen(true)}>{ui('Accrue due charges / pay later')} ({data.due_pending_count||0})</Button>
    </div>}
    <AccountingPeriodPicker idPrefix="recurring-bill-dates" allowOpen from={period.from} to={period.to} onChange={changePeriod}/>
    {data&&<PrepaidExpenseRegister rows={data.prepaid_rows} canManage={data.can_manage} onRefresh={load}/>}
    {data&&<section aria-label={ui('Recurring expense summary')} className="grid grid-cols-2 gap-3 rounded-xl border bg-secondary p-4 sm:hidden"><div><p className="text-xs text-muted-foreground">{ui(boundedPeriod?'Charges in selected period':'Charges this month')}</p><strong className="mt-1 block text-lg tabular-nums">{formatXAF(summaryRows.reduce((n,r)=>n+(Number(r.amount)||0),0))}</strong></div><div><p className="text-xs text-muted-foreground">{ui('Accrued / unpaid')}</p><strong className="mt-1 block text-lg tabular-nums text-destructive">{formatXAF((data.rows||[]).filter(r=>['open','partially_paid','overdue'].includes(r.status)).reduce((n,r)=>n+(Number(r.balance)||0),0))}</strong></div></section>}
    {!phone&&setupTools}
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{uiMessage(error)}</p>}
    {!phone&&data&&<div className="rounded-xl border bg-white p-3"><span className="text-sm text-slate-600">{ui('Awaiting expense recognition')}</span><strong className="mt-1 block text-xl">{formatXAF(data.pending_total)}</strong><p className="mt-1 text-xs text-slate-500">{ui('Pending charges are not yet included in profit and loss. Pay or accrue them to complete the month.')}</p></div>}
    {phone?<details className="rounded-xl border bg-white p-3"><summary className="min-h-8 cursor-pointer text-xs font-semibold">{ui('Search & filters')}</summary><div className="mt-2"><div className="flex min-w-0 flex-wrap gap-2"><div className="relative min-w-0 flex-1"><Search size={16} className="absolute left-3 top-3 text-slate-400"/><Input aria-label={ui('Search recurring expenses')} className="pl-9" placeholder={ui('Search recurring expenses')} value={query} onChange={e=>setQuery(e.target.value)}/></div><select aria-label={ui('Expense status')} value={filter} onChange={e=>setFilter(e.target.value)} className="h-10 max-w-full rounded-md border bg-white px-2 text-sm">{phone&&!boundedPeriod&&<option value="overview">{ui('Current month & unpaid')}</option>}<option value="pending">{ui('To review')}</option><option value="unpaid">{ui('Accrued / unpaid')}</option><option value="all">{ui('All statuses')}</option></select></div></div><p className="mt-2 text-xs text-muted-foreground">{ui('Pending charges are not yet included in profit and loss. Pay or accrue them to complete the month.')}</p></details>:<><div className="flex min-w-0 flex-wrap gap-2"><div className="relative min-w-0 flex-1"><Search size={16} className="absolute left-3 top-3 text-slate-400"/><Input aria-label={ui('Search recurring expenses')} className="pl-9" placeholder={ui('Search recurring expenses')} value={query} onChange={e=>setQuery(e.target.value)}/></div><select aria-label={ui('Expense status')} value={filter} onChange={e=>setFilter(e.target.value)} className="h-10 max-w-full rounded-md border bg-white px-2 text-sm">{phone&&!boundedPeriod&&<option value="overview">{ui('Current month & unpaid')}</option>}<option value="pending">{ui('To review')}</option><option value="unpaid">{ui('Accrued / unpaid')}</option><option value="all">{ui('All statuses')}</option></select></div></>}

    {loading?<p role="status">{ui('Loading...')}</p>:<div className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map(row=>phone?<MobileRecurringCard key={row.id} row={row} canManage={data.can_manage} onSelect={setSelected}/>:<article key={row.id} className="min-w-0 rounded-xl border bg-white p-3"><div className="flex gap-3"><CalendarClock size={22} className="mt-1 shrink-0 text-emerald-700"/><div className="min-w-0 flex-1"><h2 className="break-words font-semibold">{row.account_name}</h2><p className="truncate text-xs text-slate-500">{row.supplier_name} · {row.period}</p></div></div><div className="mt-3 flex flex-wrap items-center justify-between gap-2"><strong>{formatXAF(row.status==='paid'?row.amount:row.balance)}</strong><span className="text-xs text-slate-500">{ui(row.status==='pending'?'To review':row.status==='paid'?'Paid':'Accrued / unpaid')}</span></div><p className="mt-1 text-xs text-slate-500">{ui('Due')} {formatDate(row.due_date)}</p>{row.status==='pending'&&row.blocked&&<p className="mt-2 text-xs text-red-700">{ui(row.blocked_reason||'Reactivate the expense account before posting.')}</p>}{data.can_manage&&(row.status==='pending'||row.balance>0)&&<><div className="mt-3 grid grid-cols-2 gap-2 sm:hidden"><Button variant="outline" disabled={row.status!=='pending'||row.blocked||row.pending_payment} onClick={()=>setSelected({...row,preferredAction:'accrue'})}>{ui(row.status==='pending'?'Accrue / pay later':'Accrued')}</Button><Button disabled={row.status==='pending'&&row.blocked||row.pending_payment} onClick={()=>setSelected({...row,preferredAction:'pay'})}>{ui(row.pending_payment?'Pending':'Pay balance')}</Button></div><Button className="mt-3 hidden w-full sm:inline-flex" variant={row.status==='pending'?'default':'outline'} disabled={row.status==='pending'&&row.blocked||row.pending_payment} onClick={()=>setSelected(row)}>{ui(row.pending_payment?'Payment awaiting processing':row.status==='pending'?'Review charge':'Pay balance')}</Button></>}</article>)}{!rows.length&&<p className="col-span-full rounded-xl border border-dashed p-6 text-center text-sm text-slate-500">{ui(data?.accounts?.some(a=>a.recurring_expense)?'No recurring charges in this view.':'No recurring expenses have been configured.')}</p>}</div>}
    {phone&&<p className="text-xs text-muted-foreground">{ui('This payment clears the payable. The expense will not be charged again.')}</p>}
    {phone&&<details className="rounded-xl border bg-card p-3"><summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">{ui('Recurring expense tools')}</summary><div className="mt-2 space-y-4">{setupTools}</div></details>}
    {rentMatchOpen&&data&&<RentPaymentMatchDialog onClose={()=>setRentMatchOpen(false)} onDone={()=>{setRentMatchOpen(false);setNotice(ui('Rent payment matched to the selected months.'));load();}}/>}
    {schedule&&data&&<RecurringScheduleDialog key={schedule.id||'new'} data={data} account={schedule.id?schedule:undefined} onEdit={setSchedule} onRefresh={load} onPrepaid={()=>{setSchedule(null);setPrepaidOpen(true);}} onClose={()=>setSchedule(null)} onDone={()=>{setSchedule(null);setNotice(ui('Monthly schedule saved.'));load();}}/>}
    {prepaidOpen&&data&&<PrepaidExpenseDialog data={data} onClose={()=>setPrepaidOpen(false)} onDone={()=>{setPrepaidOpen(false);setPeriod({from:'',to:''});setNotice(ui('Upfront payment recorded. Review the monthly amounts under Prepaid expenses.'));}}/>}
    {dueOpen&&data&&<RecurringDueDialog data={data} onClose={()=>setDueOpen(false)} onDone={()=>{setDueOpen(false);setNotice(ui('Reviewed due charges were recognized as unpaid payables. No cash was paid.'));load();}}/>}
    {selected&&<ChargeDialog row={selected} data={data} onClose={()=>setSelected(null)} onDone={()=>{setSelected(null);load();}}/>}
  </main>;
}
