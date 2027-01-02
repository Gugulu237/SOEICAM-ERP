import React,{useEffect,useState} from 'react';
import {CalendarClock,ChevronRight,RefreshCw,ArrowLeft,HandCoins} from 'lucide-react';
import {Link} from '@/lib/router';
import {ui,uiMessage,getLocale} from '@/lib/i18n';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {formatXAF} from '@/lib/formatters';
import {businessDate} from '@/lib/business-date';
import {canOpenFieldPath} from '@/lib/permissions';
import {permitsWorkspace} from '@/lib/workspace-navigation';
import {loadMobileAccountingSummary} from '../loadMobileAccountingSummary';
import {recurringExpenseRequest} from '@/lib/recurring-expense-client';
import {Button} from '@/components/ui/button';
import {canReadCashConfirmations,loadCashConfirmations} from '@/lib/cash-confirmations';

export default function MobileAccountingHome({preview=false,actions,children}){
  const {role,principalRole,employee,allowedModules}=useCurrentUser();
  const today=businessDate(),month=new Date(today+'T12:00:00').toLocaleDateString(getLocale(),{month:'long',year:'numeric'});
  const canOpen=path=>canOpenFieldPath(role,path,allowedModules)&&permitsWorkspace(path,allowedModules);
  const financeEnabled=!preview&&canOpen('/accounting'),chargesEnabled=!preview&&['admin','cashier'].includes(role)&&canOpen('/accounting/recurring-expenses');
  const cashEnabled=!preview&&canOpen('/cashier')&&canReadCashConfirmations({principalRole,role,employee,allowedModules});
  const [data,setData]=useState(null),[charges,setCharges]=useState(null),[error,setError]=useState(''),[chargesError,setChargesError]=useState(''),[version,setVersion]=useState(0),[cash,setCash]=useState({data:null,error:''});
  useEffect(()=>{if(!financeEnabled)return;let active=true;setError('');setData(null);loadMobileAccountingSummary().then(v=>{if(active)setData(v);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[version,financeEnabled]);
  useEffect(()=>{if(!chargesEnabled)return;let active=true;setCharges(null);setChargesError('');recurringExpenseRequest().then(v=>{if(active)setCharges(v);}).catch(e=>{if(active)setChargesError(e.message);});return()=>{active=false;};},[version,chargesEnabled]);
  useEffect(()=>{if(!cashEnabled)return;let active=true;setCash({data:null,error:''});loadCashConfirmations({principalRole,role,employee,allowedModules},{date:today}).then(value=>{if(active)setCash({data:value,error:''});}).catch(cause=>{if(active)setCash({data:null,error:cause.message});});return()=>{active=false;};},[version,cashEnabled,today,principalRole,role,employee,allowedModules]);
  const reviewCharges=chargesEnabled?(charges?.rows||[]).filter(r=>r.status==='pending'||r.balance>0):[],cashRows=cashEnabled?cash.data?.rows||[]:[];
  const money=v=>v==null?'—':formatXAF(v);
  const balances = [
    ['Net profit / loss',data?.netProfit],
    ['Treasury',data?.treasury], ['Payables',data?.payables], ['Receivables',data?.receivables],
  ];
  return <div data-sleek-accounting-home className="min-w-0 space-y-4">
    <header className="flex items-center gap-3">
      <Link to="/" aria-label={ui('Return to your dashboard')} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border bg-white"><ArrowLeft size={20}/></Link>
      <div className="min-w-0 flex-1"><h1 className="text-xl font-bold">{ui('Accounting')}</h1></div>
      <Button variant="outline" size="icon" className="h-11 w-11 rounded-xl" aria-label={ui('Refresh')} onClick={()=>setVersion(v=>v+1)}><RefreshCw size={17}/></Button>
    </header>
    {financeEnabled&&error&&<p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{uiMessage(error)}</p>}
    {children}
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-slate-200">
      {balances.map(([label,value],index)=><div key={label} className="min-w-0 bg-white p-3">
        <dt className="text-xs font-medium text-slate-600">{ui(label)}</dt>
        <dd className="mt-1 break-words text-base font-bold tabular-nums text-slate-900">{money(financeEnabled?value:null)}</dd>
        {index===0&&<dd className="mt-1 text-xs capitalize text-slate-600">{month} · {ui('Posted journals')}</dd>}
      </div>)}
    </dl>
    {(chargesEnabled||cashEnabled)&&<section><h2 className="mb-2 text-sm font-semibold text-slate-900">{ui('To review')}</h2><div className="divide-y rounded-xl border bg-white">
      {cashRows.slice(0,3).map(row=><Link key={row.id} to="/cashier?section=handovers" className="flex min-h-16 items-center gap-3 p-3"><HandCoins size={20} className="shrink-0 text-primary"/><span className="min-w-0 flex-1"><strong className="block text-sm">{ui('Cash awaiting confirmation')}</strong><span className="block break-words text-xs text-muted-foreground">{row.name} · {row.reference}</span></span><span className="shrink-0 text-xs font-semibold tabular-nums">{formatXAF(row.amount)}</span><ChevronRight size={15}/></Link>)}
      {cashEnabled&&cashRows.length>3&&<Link to="/cashier?section=handovers" className="block min-h-11 p-3 text-xs font-semibold text-primary">{ui('Review cash receipts')} · {cashRows.length}</Link>}
      {cashEnabled&&!cash.data&&!cash.error&&<p role="status" className="p-4 text-xs text-muted-foreground">{ui('Loading cash confirmations...')}</p>}
      {cashEnabled&&cash.error&&<p role="alert" className="p-4 text-xs text-red-700">{uiMessage(cash.error)}</p>}
      {reviewCharges.slice(0,5).map(row=><Link key={row.id} to="/accounting/recurring-expenses" className="flex min-h-16 items-center gap-3 p-3"><CalendarClock size={20} className="shrink-0 text-primary"/><span className="min-w-0 flex-1"><strong className="block text-sm">{row.account_name}</strong><span className="block text-xs text-muted-foreground">{row.period} · {ui(row.status==='pending'?'To review':'Accrued / unpaid')}</span></span><span className="text-xs font-semibold tabular-nums">{formatXAF(row.balance)}</span><ChevronRight size={15}/></Link>)}
      {chargesEnabled&&chargesError&&<p role="alert" className="p-4 text-xs text-red-700">{uiMessage(chargesError)}</p>}
      {chargesEnabled&&!charges&&!chargesError&&<p role="status" className="p-4 text-xs text-muted-foreground">{ui('Loading recurring expenses...')}</p>}
      {chargesEnabled&&charges&&!reviewCharges.length&&<p className="p-4 text-sm text-muted-foreground">{ui('No recurring charges in this view.')}</p>}
      {cashEnabled&&cash.data&&!cashRows.length&&<p className="p-4 text-xs text-muted-foreground">{ui('No cash awaiting confirmation.')}</p>}
    </div></section>}
    {actions}
  </div>;
}
