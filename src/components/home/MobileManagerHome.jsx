import React,{useEffect,useState} from 'react';
import ManagerReceivables from './ManagerReceivables';
import {loadMobileAccountingSummary} from '@/components/accounting/loadMobileAccountingSummary';
import {recurringExpenseRequest} from '@/lib/recurring-expense-client';
import ProductThumb from '@/components/shared/ProductThumb';
import { Receipt, Package, Factory, Calculator, ShoppingCart, Users, Bell, ChevronRight, PlusCircle, CheckSquare, BarChart3, BookOpen, Contact } from 'lucide-react';
import { Link } from '@/lib/router';
import { ui,uiMessage } from '@/lib/i18n';
import { managerSnapshot, cashierSnapshot, productionSnapshot } from '@/lib/staff-dashboard';
import { formatXAF, formatAccountingXAF, formatDate } from '@/lib/formatters';
import { useWorkspaceAccess } from './WorkspaceAccess';

// Layout from Sleek Accueil GM v3. Figures are exclusively ERP snapshots.
export default function MobileManagerHome({data, loading, preview}) {
  const summary=managerSnapshot(data || {}), cash=cashierSnapshot(data || {}), production=productionSnapshot(data || {});
  const {canOpen}=useWorkspaceAccess();
  const [finance,setFinance]=useState({data:null,error:''});
  const [recurring,setRecurring]=useState({data:null,error:''});
  const financeAllowed=!preview&&canOpen('/accounting'),recurringAllowed=financeAllowed&&!!data?.date&&canOpen('/accounting/recurring-expenses');
  useEffect(()=>{if(!financeAllowed||!data?.date)return;let active=true;setFinance({data:null,error:''});loadMobileAccountingSummary({monthStart:data.date,date:data.date}).then(value=>{if(active)setFinance({data:value,error:''});}).catch(error=>{if(active)setFinance({data:null,error:error.message});});return()=>{active=false;};},[data?.date,financeAllowed]);
  useEffect(()=>{if(!recurringAllowed)return;let active=true,generation=0;const load=()=>{const current=++generation;setRecurring({data:null,error:''});recurringExpenseRequest(null,{summary:'alerts'}).then(value=>{if(active&&current===generation)setRecurring({data:value,error:''});}).catch(error=>{if(active&&current===generation)setRecurring({data:null,error:error.message});});};load();window.addEventListener('soeicam:recurring-expenses',load);window.addEventListener('focus',load);return()=>{active=false;window.removeEventListener('soeicam:recurring-expenses',load);window.removeEventListener('focus',load);};},[data?.date,recurringAllowed]);
  const financeData=financeAllowed&&finance.data?.date===data?.date?finance.data:null,recurringData=recurringAllowed&&recurring.data?.date===data?.date?recurring.data:null;
  const ready=!!data?.date&&!loading;
  const modules=[['Sales','/sales?tab=all',Receipt],['Stock','/inventory?section=items&filter=finished&area=all',Package],['Manufacturing','/manufacturing',Factory],['Accounting','/accounting',Calculator],['Customers','/customers?view=list',Contact],['Journal Entries','/accounting?tab=journals',BookOpen],['Purchases','/purchases',ShoppingCart],['Team','/team-workspaces',Users]];
  const queues=(data?.approvalQueues || []).filter(q=>q.count>0);
  const pendingReports=data?.pendingOutletReports||0;
  const alerts=[...(pendingReports?[{key:'daily-sales',label:'Daily sales awaiting confirmation',value:pendingReports,path:'/outlet-reports?tab=reports&review=pending'}]:[]),...queues.map(q=>({key:q.key,label:q.title,value:q.count,path:q.path})),...(recurringData?.overdue_accrued_count?[{key:'recurring-accrued',label:'Overdue recurring payables',value:formatXAF(recurringData.overdue_accrued_total),detail:ui('{0} accrued unpaid charges',recurringData.overdue_accrued_count),path:'/accounting/recurring-expenses'}]:[]),...(recurringData?.overdue_pending_count?[{key:'recurring-pending',label:'Overdue recurring charges to recognize',value:formatXAF(recurringData.overdue_pending_total),detail:ui('{0} scheduled charges not yet included in profit',recurringData.overdue_pending_count),path:'/accounting/recurring-expenses'}]:[]),...(production.expired.length+production.expiring.length?[{key:'expiry',label:'Expired / expiring lots',value:production.expired.length+production.expiring.length,path:'/manufacturing?section=quality&quality=expiry'}]:[])].filter(a=>canOpen(a.path));
  const money=value=>ready?formatAccountingXAF(value):'—';
  const dayQuery=ready?'?'+new URLSearchParams({from:data.date,to:data.date}):'';
  const figures=[
    {label:'Sales today',value:financeData?.sales,path:'/sales-reports'+dayQuery},
    {label:'Posted net profit today',value:financeData?.netProfit,path:'/reports'+dayQuery+'#posted-profit'},
    {label:'Company treasury',value:cash.balance,path:'/accounting/treasury?view=active-accounts',note:ui('Current balance')},
    {label:'Outstanding invoice balances',value:summary.receivables,path:'/accounting/receivables?balance=open&dueAsOf='+data?.date,note:ui('Current balance')}
  ];
  const salePath='/sales/new';
  return <div data-sleek-screen="accueil-gm" className="space-y-4">
    {!preview&&canOpen(salePath)&&<Link to={salePath} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground"><PlusCircle size={18}/>{ui('Record sale')}</Link>}
    <section className="rounded-xl border bg-white p-3" aria-label={ui('Today')}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{ui('Today')}</h2><span className="text-xs text-muted-foreground">{ready ? formatDate(data.date) : null}</span></div>
      <div className="grid grid-cols-2 gap-x-3">
        {figures.map(({label,value,path,note})=>{
          const content=<><span className="block text-xs leading-4 text-muted-foreground">{ui(label)}</span><strong className="block break-words text-base leading-snug tabular-nums">{value==null?'–':money(value)}</strong>{note&&<span className="block text-xs text-muted-foreground">{note}</span>}</>;
          const style="min-w-0 border-t py-2";
          return ready&&!preview&&value!=null&&canOpen(path)?<Link key={label} to={path} className={style+" flex min-h-12 items-center gap-1 rounded-sm focus-visible:ring-2 focus-visible:ring-primary"}><span className="min-w-0 flex-1">{content}</span><ChevronRight size={14} aria-hidden="true" className="shrink-0 text-primary"/></Link>:<div key={label} className={style}>{content}</div>;
        })}
      </div>
    </section>
    {financeAllowed&&finance.error&&<p role="alert" className="text-xs text-red-700">{uiMessage(finance.error)}</p>}
    {recurringAllowed&&recurring.error&&<p role="alert" className="text-xs text-red-700">{uiMessage(recurring.error)}</p>}
    {ready && summary.overdue.length>0 && <ManagerReceivables summary={summary} date={data.date} ready={ready} preview={preview} compact/>}
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2"><h2 className="text-base font-semibold">{ui('Alerts')}</h2>{!preview&&canOpen('/approvals')&&<Link to="/?section=approvals" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary">{ui('Review approvals')}</Link>}</div>
      {!ready||!alerts.length&&recurringAllowed&&!recurringData&&!recurring.error
        ? <p role="status" className="text-sm text-muted-foreground">{ui('Loading live records...')}</p>
        : !alerts.length
        ? <p className="text-sm text-muted-foreground">{ui('No pending items in these approval queues.')}</p>
        : <div className="divide-y rounded-xl border bg-white">{alerts.map(alert=>{
          const content=<><Bell size={17} aria-hidden="true" className="shrink-0 text-amber-800"/><span className="min-w-0 flex-1 break-words font-semibold">{ui(alert.label)}{alert.detail&&<span className="mt-0.5 block text-xs font-normal text-muted-foreground">{alert.detail}</span>}</span><strong className="max-w-[40%] break-words text-right tabular-nums">{alert.value}</strong></>;
          const style="flex min-h-12 items-center gap-2 px-3 py-2 text-sm";
          return preview?<div key={alert.key} className={style}>{content}</div>:<Link key={alert.key} to={alert.path} className={style}>{content}<ChevronRight size={15} aria-hidden="true" className="shrink-0"/></Link>;
        })}</div>}
    </section>
    <section>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2"><h2 className="text-base font-semibold">{ui('Modules')}</h2>{!preview&&canOpen('/manufacturing?section=assembly-history')&&<Link to="/manufacturing?section=assembly-history" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary">{ui('Assembly history')}</Link>}</div>
      <div className="grid grid-cols-2 gap-2">{modules.filter(([,path])=>canOpen(path)).map(([label,path,Icon])=>{
        const content=<><Icon size={18} aria-hidden="true" className="shrink-0 text-primary"/><span className="min-w-0 break-words">{ui(label)}</span></>;
        const style="flex min-h-12 min-w-0 items-center gap-2 rounded-xl border bg-white px-2.5 py-2 text-sm font-semibold";
        return preview?<div key={path} className={style}>{content}</div>:<Link key={path} to={path} className={style}>{content}</Link>;
      })}</div>
    </section>
    {canOpen('/inventory?section=alerts')&&!!data?.riskLots?.length&&<section className="space-y-2">
      <h2 className="text-base font-semibold">{ui('Stock alerts')}</h2>
      {data.riskLots.slice(0,3).map(lot=>{
        const content=<><ProductThumb product={data.products?.find(p=>p.id===lot.product_id)||{name:lot.product_name}} size={40}/><span className="min-w-0 flex-1"><strong className="block break-words text-sm">{lot.product_name}</strong><span className="text-xs text-muted-foreground">{[lot.batch_number,lot.expiry_date].filter(Boolean).join(' · ')}</span></span><strong className="text-sm tabular-nums">{lot.quantity}</strong></>;
        const style="flex min-h-12 items-center gap-2 rounded-xl border bg-white px-3 py-2";
        const key=lot.id||lot.batch_number;
        return preview?<div key={key} className={style}>{content}</div>:<Link key={key} to="/inventory?section=alerts" className={style}>{content}</Link>;
      })}
    </section>}
    <details className="rounded-xl border bg-white p-3"><summary className="min-h-11 cursor-pointer text-sm font-semibold">{ui('Other tools')}</summary><div className="mt-3 space-y-3"><div className="grid grid-cols-2 gap-3">{[['Approvals','/?section=approvals',CheckSquare],['Quick reports','/?section=quick-reports',BarChart3]].map(([label,path,Icon])=>!preview&&canOpen(path)&&<Link key={path} to={path} className="flex items-center gap-2 rounded-xl border bg-card p-3 text-sm"><Icon size={18}/>{ui(label)}</Link>)}</div></div></details>
  </div>;
}
