'use client';
import React,{useEffect,useState} from 'react';
import {ui} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {Link,useSearchParams} from '@/lib/router';
import {accountingPeriodRange} from '@/lib/accounting-period';
import {invokeFieldOps,errorMessage} from '@/lib/field-ops';
import {syncAssetDepreciation} from '@/lib/asset-depreciation-client';
import DepreciationStatus from '@/components/assets/DepreciationStatus';
import {businessDate} from '@/lib/business-date';
import {permitsWorkspace} from '@/lib/workspace-navigation';
import {formatXAF,formatAccountingXAF,formatNumber,formatDate} from '@/lib/formatters';
import {Button} from '@/components/ui/button';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import FinancePeriodControls from '@/components/accounting/FinancePeriodControls';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import HelpNotice from '@/components/shared/HelpNotice';
import {RefreshCw,ArrowUpRight} from 'lucide-react';
export default function Reports(){
 useLocaleRender();const phone=usePhoneLayout();const {role,allowedModules,loading:authLoading}=useCurrentUser(),today=businessDate();
 const [depreciation,setDepreciation]=useState(null),[periodValid,setPeriodValid]=useState(true);
 const [params,setParams]=useSearchParams();
 const range=accountingPeriodRange({mode:'custom',from:params.get('from'),to:params.get('to')},{maxDate:today}) || {from:today.slice(0,8)+'01',to:today};
 const {from,to}=range;
 const setRange=({from,to})=>setParams(query=>{query.set('from',from);query.set('to',to);return query;},{replace:true});
 const [data,setData]=useState(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[version,setVersion]=useState(0);
 useEffect(()=>{if(authLoading||role!=='admin')return;let active=true;setBusy(true);setError('');syncAssetDepreciation().then(status=>{if(active)setDepreciation(status);return invokeFieldOps({action:'businessOverview',from,to});}).then(r=>{if(active)setData(r.data);}).catch(e=>{if(active)setError(errorMessage(e));}).finally(()=>{if(active)setBusy(false);});return()=>{active=false;};},[authLoading,role,from,to,version]);
 if(authLoading)return <p role="status">{ui('Loading reports...')}</p>;
 if(role!=='admin')return <p role="alert">{ui('Company reports are restricted to administrators.')}</p>;
 const profitLabel=from===today&&to===today?'Posted net profit today':'Posted net profit';
 const asOf=data?.as_of||today;
 const canOpenLedger=!allowedModules||allowedModules.includes('accounting');
 const overduePath='/accounting/receivables?balance=overdue&dueAsOf='+asOf;
 const cards=data?[['Sales revenue',data.sales],['Operating expenses',data.expenses],[profitLabel,data.profit],['Available treasury balance',data.cash]]:[];
 const shortcuts=[['/sales-reports?'+new URLSearchParams(range),'Sales report'],['/expenses','Expense report'],['/accounting/statements?'+new URLSearchParams(range),'Financial Statements'],['/accounting/cash-flow','Cash Flow & History'],['/accounting/receivables','Receivables'],['/accounting/payables','Payables'],['/sales?tab=outlets','Outlet Reports']];
 return <main className="min-w-0 space-y-5">
 <header className="flex items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-2"><h1 className="text-2xl font-bold">{ui('Reports')}</h1><HelpNotice title={ui('Company overview')}><p>{ui('Revenue, costs and profit use posted journals in the selected period. Drafts and rejected transactions are excluded. Profit includes posted payroll and other income. Unpaid invoices, supplier bills, inventory and treasury balances show the current position.')}</p><p>{ui('Purchases and cash payments are not subtracted a second time from posted profit. Open the detailed statements to review accounting entries.')}</p></HelpNotice></div><Button variant="outline" disabled={busy} onClick={()=>setVersion(v=>v+1)}><RefreshCw size={16} className={busy?'animate-spin':''}/><span className="ml-2">{ui('Refresh')}</span></Button></header>
 <FinancePeriodControls phone={phone} valid={periodValid} period={range}>
   <AccountingPeriodPicker {...range} maxDate={today} onChange={setRange} onValidityChange={setPeriodValid}/>
 </FinancePeriodControls>
 {error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
 {busy&&<p role="status" className="text-sm text-slate-500">{ui('Loading reports...')}</p>}
 {!busy&&!error&&<DepreciationStatus status={depreciation} canManage />}
 {data&&!error&&<div aria-busy={busy} className={busy?'pointer-events-none space-y-5 opacity-60':'space-y-5'}>
 <section aria-label={ui('Company situation')} className="grid grid-cols-2 gap-3 xl:grid-cols-4">{cards.map(([title,value])=><div key={title} id={title===profitLabel?'posted-profit':undefined} className="min-w-0 rounded-2xl border bg-white p-4"><p className="text-xs text-slate-500">{ui(title)}</p><p className={'mt-2 break-words text-xl font-bold '+(title===profitLabel?(value<0?'text-red-700':'text-green-800'):'text-slate-900')}>{formatXAF(value)}</p>{title==='Sales revenue'&&<p className="mt-1 text-xs text-slate-500">{ui('Cost of sales: {0}',formatXAF(data.cogs))}</p>}{title===profitLabel&&data.margin!==null&&<p className="mt-1 text-xs text-slate-500">{ui('Margin: {0}%',formatNumber(data.margin,1))}</p>}{title===profitLabel&&data.other_income!==0&&<p className="mt-1 text-xs text-slate-500">{ui('Other income: {0}',formatXAF(data.other_income))}</p>}</div>)}</section>
 <section className="space-y-2">
   <h2 className="text-sm font-semibold">{ui('Current balances as of {0}',formatDate(asOf))}</h2>
   <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">{[
     ['Unpaid invoices',data.unpaid_invoices.amount,'/accounting/receivables?balance=open&dueAsOf='+asOf],
     ['Of which overdue',data.overdue_invoices.amount,overduePath],
     ['Unpaid supplier bills',data.unpaid_bills.amount,'/accounting/payables?balance=open&dueAsOf='+asOf],
     ['Inventory value',data.inventory.amount]
   ].map(([title,value,path])=>{
     const clickable=canOpenLedger&&path;
     const content=<><span className="block text-xs text-muted-foreground">{ui(title)}</span><strong className="mt-1 block break-words tabular-nums">{formatAccountingXAF(value)}</strong></>;
     const style="min-w-0 rounded-xl border bg-white px-3 py-2";
     return clickable?<Link key={title} to={path} className={style+" flex min-h-12 items-center gap-1"}><span className="min-w-0 flex-1">{content}</span><ArrowUpRight size={15} aria-hidden="true" className="shrink-0 text-primary"/></Link>:<div key={title} className={style}>{content}</div>;
   })}</div>
 </section>
 <div className="grid gap-4 lg:grid-cols-2"><section className="rounded-2xl border bg-white p-4"><h2 className="mb-3 font-semibold">{ui('Needs attention')}</h2><div className="divide-y">{[[overduePath,'Overdue invoices',data.overdue_invoices.count],['/approvals','Expense approvals',data.pending_expenses.count],['/cashier','Commercial cash outstanding',formatXAF(data.commercial_cash.amount)],['/manufacturing','Active Production',data.active_production]].filter(([path])=>permitsWorkspace(path,allowedModules)).map(([to,title,value])=><Link key={title} to={to} className="flex min-h-12 items-center justify-between gap-3 py-3 text-sm"><span>{ui(title)}</span><span className="flex shrink-0 items-center gap-2 font-semibold">{value}<ArrowUpRight size={15}/></span></Link>)}</div></section>
 <details open={phone ? undefined : true} className="rounded-2xl border bg-white px-4"><summary className="cursor-pointer py-3 font-semibold">{ui('Expense breakdown')}</summary><div className="pb-3">{data.expense_breakdown.length?data.expense_breakdown.map(row=><div key={row.name} className="flex justify-between gap-3 border-b py-3 text-sm last:border-0"><span className="min-w-0">{row.name}</span><span className="shrink-0 font-medium">{formatXAF(row.amount)}</span></div>):<p className="text-sm text-slate-500">{ui('No posted expenses in this period.')}</p>}</div></details></div>
 <details open={phone ? undefined : true} className="rounded-2xl border bg-white px-4"><summary className="cursor-pointer py-3 font-semibold">{ui('Sales by day')}</summary><div className="pb-3">{data.sales_trend.length?<div className="max-h-64 divide-y overflow-y-auto">{data.sales_trend.map(row=><div key={row.date} className="flex justify-between gap-3 py-2 text-sm"><span>{formatDate(row.date)}</span><span className="font-medium">{formatXAF(row.amount)}</span></div>)}</div>:<p className="text-sm text-slate-500">{ui('No posted sales in this period.')}</p>}</div></details>
 </div>}
 <nav aria-label={ui('Detailed reports')} className="space-y-2">
   <h2 className="font-semibold">{ui('Detailed reports')}</h2>
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{shortcuts.filter(([to])=>permitsWorkspace(to,allowedModules)).map(([to,label])=><Link key={to} to={to} className="flex min-h-12 items-center justify-between gap-2 rounded-xl border bg-white p-3 text-sm font-medium">{ui(label)}<ArrowUpRight size={15} aria-hidden="true" className="shrink-0"/></Link>)}</div>
 </nav>
 </main>;
}
