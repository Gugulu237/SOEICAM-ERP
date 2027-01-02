import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {businessDate} from '@/lib/business-date';
import {accountingPeriodRange,isInDateRange} from '@/lib/accounting-period';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import {useMenuBack} from '@/hooks/useMenuBack';
import ReportExport from '@/components/shared/ReportExport';
import {salesStatusDocument} from '@/lib/sales-report-documents';

/* localized-messages */
import { sourceMessage, uiMessage } from '@/lib/i18n';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React,{useEffect,useState} from 'react';
import dynamic from 'next/dynamic';
import { erp } from '@/api/erpClient';
import { useNavigate,useSearchParams } from '@/lib/router';
import { readAll } from '@/lib/field-pos';
import { formatXAF,formatDate } from '@/lib/formatters';
import PageHeader from '@/components/shared/PageHeader';
import DataTable from '@/components/shared/DataTable';
import StatusBadge from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';

import { useCurrentUser } from '@/hooks/useCurrentUser';
import {canRecordAccountantStock} from '@/lib/accountant-stock-access';
import PromotionExchangeHistory from '@/components/sales/PromotionExchangeHistory';
import CompanySalesRegister from '@/components/sales/CompanySalesRegister';
import { Plus,RefreshCw,ReceiptText,ClipboardList,FileText,Truck,Store,Gift,BarChart3 } from 'lucide-react';
const DashboardSalesDocuments=dynamic(()=>import('@/components/sales/DashboardSalesDocuments'));
const InvoiceWorkspace=dynamic(()=>import('@/components/sales/InvoiceWorkspace'));
const FieldSalesPanel=dynamic(()=>import('@/components/sales/FieldSalesPanel'));
const OutletReports=dynamic(()=>import('@/views/OutletReports'));

export default function Sales() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const {role,loading}=useCurrentUser();
  if(loading)return <p role="status" className="py-8 text-sm text-slate-500">{ui("Loading sales…")}</p>;
  return <SalesWorkspace readOnly={['production_manager','warehouse_manager'].includes(role)}/>;
}
function SalesWorkspace({readOnly=false}) {
  const phone=usePhoneLayout();
  useInterfaceLanguage();
  const {role,principalRole,employee,allowedModules}=useCurrentUser(),navigate=useNavigate(),[params,setParams]=useSearchParams();
  const documents=params.get('scope')==='posted' && ['invoices','field'].includes(params.get('tab'));
  const backToMenu=useMenuBack(documents?'/':'/sales');
  const accountingEntryAllowed=canRecordAccountantStock(principalRole||role,employee,allowedModules);
  const canOpenReports = allowedModules?.includes('sales_reports') ?? ((principalRole || role) === 'admin');
  const openReports = period => navigate('/sales-reports' + (period ? '?' + new URLSearchParams({from:period.from,to:period.to}) : ''));
  const choices=readOnly?[{key:'all',label:ui('Company sales'),Icon:ReceiptText},{key:'promotions',label:ui('Dégustations & exchanges'),Icon:Gift}]:[
    {key:'new',label:ui('New sale'),Icon:Plus},
    {key:'all',label:ui('All sales'),Icon:ReceiptText},
    {key:'promotions',label:ui('Dégustations & exchanges'),Icon:Gift},
    {key:'orders',label:ui('Sales orders'),Icon:ClipboardList},
    {key:'invoices',label:ui('Invoices'),Icon:FileText},
    ...(role==='admin'?[{key:'field',label:ui('Field sales'),Icon:Truck},{key:'outlets',label:ui('Outlet reports'),Icon:Store}]:[])
  ];
  const tab=choices.some(choice=>choice.key===params.get('tab')&&choice.key!=='new')?params.get('tab'):params.get('tab')==='home'?'home':phone?'all':'home';
  const selected=choices.find(choice=>choice.key===tab);
  if (documents) {
    const kind=params.get('tab'), has=module=>!Array.isArray(allowedModules)||allowedModules.includes(module);
    if ((principalRole||role)!=='admin' || !has('sales') || (kind==='field'&&!has('commercial'))) return <p role="alert">{ui('Access denied')}</p>;
    const period=accountingPeriodRange({mode:'custom',from:params.get('from'),to:params.get('to')},{maxDate:businessDate()});
    return <div className="min-w-0 space-y-4"><PageHeader back={{onClick:backToMenu,label:ui('Back')}} title={ui(kind==='invoices'?'Invoiced sales':'Field supplies')}/>
      {period?<DashboardSalesDocuments key={kind+'/'+period.from+'/'+period.to} kind={kind} {...period}/>:<p role="alert">{ui('Choose a valid date range.')}</p>}
    </div>;
  }
  const menuChoices=choices.filter(choice=>choice.key!=='field');
  if(canOpenReports)menuChoices.splice(readOnly?1:2,0,{key:'reports',label:ui('Sales reports'),Icon:BarChart3});
  return <div className="min-w-0 space-y-5">
    {tab!=='promotions'&&!(phone&&tab==='all')&&<PageHeader back={tab!=='home'?{onClick:backToMenu,label:ui('Sales menu')}:undefined} title={phone&&tab==='all'?ui('Sales'):selected?.label||ui('Sales')} actions={tab!=='home'&&!readOnly&&<Button onClick={()=>navigate('/sales/new')}><Plus size={16} className="mr-1"/>{ui('New sale')}</Button>}/>}
    {tab==='home'?<nav aria-label={ui('Sales sections')} className={'mx-auto grid max-w-5xl grid-cols-2 gap-3 sm:gap-5 '+(menuChoices.length>4?'lg:grid-cols-3':'lg:grid-cols-4')}>
      {menuChoices.map(({key,label,Icon})=><button key={key} type="button" aria-label={label} onClick={()=>key==='new'?navigate('/sales/new'):key==='reports'?openReports():setParams({tab:key})} className="flex min-h-40 min-w-0 flex-col items-center justify-center gap-4 rounded-2xl border border-slate-200 bg-white px-3 py-6 text-center shadow-sm transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 sm:min-h-48">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon size={28} strokeWidth={1.7} aria-hidden="true"/></span>
        <span className="break-words text-sm font-semibold text-slate-900 sm:text-base">{label}</span>
      </button>)}
    </nav>:<section aria-label={selected?.label}>
      {tab==='all'&&<CompanySalesRegister readOnly={readOnly} onOpenReports={canOpenReports?openReports:undefined} onMenu={()=>setParams({tab:'home'})} onPromotions={()=>setParams({tab:'promotions'})}/>}
      {tab==='orders'&&<SalesOrders/>}
      {tab==='promotions'&&<PromotionExchangeHistory readOnly={readOnly} accountingEntryAllowed={accountingEntryAllowed} onBack={backToMenu}/>}
      {tab==='invoices'&&<InvoiceWorkspace/>}
      {tab==='field'&&<FieldSalesPanel/>}
      {tab==='outlets'&&<OutletReports embedded/>}
    </section>}
  </div>;
}
function SalesOrders() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const [period, setPeriod] = useState({from:'', to:''});
  const navigate=useNavigate(),[orders,setOrders]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[reload,setReload]=useState(0);
  useEffect(()=>{let active=true;setLoading(true);setError('');readAll(erp.entities.SalesOrder,{},'-created_date').then(rows=>{if(active)setOrders(rows);}).catch(()=>{if(active)setError(sourceMessage("Sales orders could not load. Refresh to retry."));}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[reload]);
  const [validPeriod,setValidPeriod] = useState(true);
  const visibleOrders = orders.filter(order=>isInDateRange(order.order_date || order.created_date, period));
  const columns=[{key:'order_number',label:ui("Order #")},{key:'customer_name',label:ui("Customer")},{key:'order_date',label:ui("Date"),render:formatDate},{key:'payment_type',label:ui("Payment"),render:v=><StatusBadge status={v}/>},{key:'total',label:ui("Total"),render:formatXAF,className:'text-right'},{key:'status',label:ui("Status"),render:v=><StatusBadge status={v}/>},{key:'id',label:'',render:(_,row)=><div className="flex flex-wrap gap-2">{['draft','confirmed','ready'].includes(row.status)&&!row.sales_supply_recorded_at&&<Button variant="outline" size="sm" onClick={e=>{e.stopPropagation();navigate('/sales/'+row.id);}}>{ui('Edit draft sale')}</Button>}{row.supply_kind!=='exchange'&&!['invoiced','cancelled','credit_hold'].includes(row.status)?<Button variant="outline" size="sm" onClick={e=>{e.stopPropagation();navigate('/sales?tab=invoices&order='+row.id);}}>{ui("Create invoice")}</Button>:null}</div>}];
  return <section className="space-y-3"><div className="flex items-center justify-between"><h2 className="font-semibold">{ui("Sales orders")}</h2><Button variant="outline" disabled={loading} onClick={()=>setReload(n=>n+1)}><RefreshCw size={15} className="mr-2"/>{ui("Refresh")}</Button></div>
    <AccountingPeriodPicker {...period} allowOpen onChange={setPeriod} onValidityChange={setValidPeriod}/>
    {error&&<p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}{loading?<p role="status" className="py-8 text-sm text-slate-500">{ui("Loading orders…")}</p>:!error&&<><ReportExport disabled={!validPeriod} getReport={()=>salesStatusDocument("orders",visibleOrders,period.from||period.to?period:undefined)}/><DataTable columns={columns} data={visibleOrders} searchFields={['order_number','customer_name']} onRowClick={row=>navigate(row.invoice_id?'/sales/invoices/'+row.invoice_id:'/sales/'+row.id)}/></>}</section>;
}
