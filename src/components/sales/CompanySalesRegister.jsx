import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import {useSearchParams} from '@/lib/router';
import MobileSalesRegister from './MobileSalesRegister';
import SalesReportExplorer, { saleSelection } from './SalesReportExplorer';
import {productSalesDocument} from '@/lib/sales-report-drilldown';
import {erp} from '@/api/erpClient';
import {readAll} from '@/lib/field-pos';
import ReportExport from '@/components/shared/ReportExport';
import {salesAnalysisDocument} from '@/lib/sales-report-documents';
import LearnMore from '@/components/shared/LearnMore';

/* localized-messages */
import { uiMessage } from '@/lib/i18n';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useEffect, useState } from 'react';
import { usePageState } from '@/lib/navigation-context';
import { Button } from '@/components/ui/button';
import DataTable from '@/components/shared/DataTable';
import { invokeFieldOps, errorMessage } from '@/lib/field-ops';
import { businessDate } from '@/lib/business-date';
import { formatAccountingXAF as formatXAF, formatDate } from '@/lib/formatters';
import { useNavigate } from '@/lib/router';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { RefreshCw,ArrowLeft,BarChart3 } from 'lucide-react';
import SalesVolumeChart from './SalesVolumeChart';
import SalesPeriodSummary from './SalesPeriodSummary';

const salesReports=[['summary','Sales summary'],['daily','By day'],['customers','By customer'],['commercials','By salesperson'],['products','Products and demand']];

export default function CompanySalesRegister({ readOnly = false, reportPage = false, initialPeriod, initialReport = 'summary', onMenu, onPromotions, onOpenReports }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const phone=usePhoneLayout(),[params]=useSearchParams();
  const mobileRegister=phone&&!reportPage&&params.get('detailed')!=='1';
  const includeDetails=mobileRegister;
  const [exchanges,setExchanges]=useState([]),[exchangeError,setExchangeError]=useState('');
  const [reportKind,setReportKind]=useState(initialReport),[analysisOpen,setAnalysisOpen]=useState(false),[selection,setSelection]=useState(null);
  const compact=mobileRegister&&!analysisOpen;
  const [showTrend,setShowTrend]=useState(false),[showPending,setShowPending]=useState(false);
  const includeProducts=reportKind==='products'&&!compact;
  const today = businessDate(), navigate = useNavigate(), { isAdmin, role } = useCurrentUser();
  const viewOnly = readOnly || role === 'production_manager';
  const rememberedPeriod = usePageState('company-sales:period', { from: mobileRegister?today:today.slice(0, 8) + '01', to: today });
  const linkedPeriod = useState(initialPeriod);
  const [period, setPeriod] = initialPeriod ? linkedPeriod : rememberedPeriod;
  const [validPeriod, setValidPeriod] = useState(true);
  const [result, setResult] = useState(null), [loading, setLoading] = useState(false), [error, setError] = useState(''), [reload, setReload] = useState(0);
  const data = validPeriod && result?.period === period && Boolean(result.includeProducts)===includeProducts ? result.data : null;
  useEffect(() => {
    let active = true, pending = false;
    setResult(null);
    const refresh = async () => {
      if (!active || pending) return;
      pending = true; setLoading(true); setError('');
      try {
        const response = await invokeFieldOps({ action: 'companySales', ...period, includeReport:true,...(includeDetails?{includeDetails:true}:{}),...(includeProducts?{includeProducts:true}:{}) });
        if (response.data.error) throw new Error(response.data.error);
        if (active) setResult({period,includeProducts,data:response.data});
      } catch (failure) { if (active) setError(errorMessage(failure)); }
      finally { pending = false; if (active) setLoading(false); }
    };
    const onFocus = () => { if (!document.hidden) refresh(); };
    refresh();
    const timer = window.setInterval(onFocus, 30000);
    window.addEventListener('focus', onFocus); document.addEventListener('visibilitychange', onFocus);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [period, reload, includeDetails, includeProducts]);
  useEffect(()=>{
    if(!mobileRegister)return;
    let active=true;
    setExchanges([]);setExchangeError('');
    readAll(erp.entities.SalesOrder,{supply_kind:'exchange',status:'delivered',order_date:{$gte:period.from,$lte:period.to}},'-order_date')
      .then(rows=>{if(active)setExchanges(rows);}).catch(failure=>{if(active)setExchangeError(errorMessage(failure));});
    return()=>{active=false;};
  },[mobileRegister,period.from,period.to,reload]);
  useEffect(()=>{setSelection(null);},[period.from,period.to]);
  const inspect=next=>{setSelection(next?.kind==='products'?null:next||null);if(next?.kind==='products')setReportKind('products');setAnalysisOpen(true);};
  if(compact)return <MobileSalesRegister onExplore={inspect} onOpenReports={onOpenReports} periodValid={validPeriod} onPeriodValidityChange={setValidPeriod} onMenu={onMenu} onPromotions={onPromotions} data={data} exchanges={exchanges} exchangeError={exchangeError} error={error} loading={loading} period={period} setPeriod={setPeriod} today={today} onReload={()=>setReload(n=>n+1)} viewOnly={viewOnly} isAdmin={isAdmin}/>;
  const chooseReport=key=>{setSelection(null);setReportKind(key);};
  const reportExport=!selection&&<ReportExport disabled={!data||loading||!!error||reportKind==='products'&&!data.product_report||!validPeriod}
    getReport={()=>reportKind==='products'?productSalesDocument(data.product_report,period):salesAnalysisDocument(data,period,reportKind)}/>;
  return <section data-sales-register className="space-y-4">
    {!reportPage&&<div className="flex flex-wrap items-center gap-2">{mobileRegister&&<Button variant="outline" size="sm" aria-label={ui('Back to sales')} onClick={()=>{setAnalysisOpen(false);setSelection(null);}}><ArrowLeft size={16} className="mr-1"/>{ui('Back to sales')}</Button>}
        <h2 className="font-semibold">{ui('Company sales')}</h2>
        {onOpenReports&&<Button type="button" variant="outline" className="min-h-11 gap-2" disabled={!validPeriod} onClick={()=>onOpenReports(period)}><BarChart3 size={16}/>{ui('Sales reports')}</Button>}
    </div>}
    <div className="flex flex-wrap items-start gap-2">
    <details className="min-w-[12rem] flex-1 rounded-xl border bg-card px-3 sm:px-4">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">{ui('Reporting period')} <span className="ml-2 text-xs font-normal text-muted-foreground">{formatDate(period.from)} – {formatDate(period.to)}</span></summary>
      <AccountingPeriodPicker {...period} maxDate={today} onChange={setPeriod} onValidityChange={setValidPeriod} className="pb-3">
        <Button variant="ghost" type="button" onClick={()=>setPeriod({from:today,to:today})}>{ui('Today')}</Button>
      </AccountingPeriodPicker>
    </details>
    <Button type="button" variant="outline" className="min-h-11" disabled={loading} onClick={()=>setReload(value=>value+1)}><RefreshCw size={15} className={'mr-2 '+(loading?'animate-spin':'')}/>{ui('Refresh')}</Button>
    </div>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{uiMessage(error)}</p>}
    {loading&&!data&&!error&&<p role="status" className="text-sm text-muted-foreground">{ui('Loading posted company sales...')}</p>}
    {data?.unverified_documents>0&&<p className="rounded-lg border bg-secondary p-3 text-xs">{data.unverified_documents}{ui(' documents have no matching posted journal and are excluded from these totals. Review their source accounting before relying on the sales overview.')}</p>}
    {data?.unverified_vat_corrections>0&&<p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">{ui('Original amounts are shown for {0} VAT corrections that need review.',data.unverified_vat_corrections)}</p>}
    {reportKind==='summary'&&!selection&&validPeriod&&<SalesPeriodSummary data={error?null:data} period={period} onSelect={setSelection}/>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      {phone?<select aria-label={ui('Sales report')} value={reportKind} onChange={event=>chooseReport(event.target.value)}
        className="min-h-11 min-w-0 flex-1 rounded-lg border bg-card px-2 text-sm font-medium">
        {salesReports.map(([key,label])=><option key={key} value={key}>{ui(label)}</option>)}
      </select>:<nav aria-label={ui('Sales report')} className="flex min-w-0 flex-wrap gap-1 rounded-xl bg-muted p-1">
        {salesReports.map(([key,label])=><button key={key} type="button" aria-pressed={reportKind===key} onClick={()=>chooseReport(key)}
          className={'min-h-11 rounded-lg px-2.5 text-sm font-medium transition-colors '+(reportKind===key?'bg-card text-primary shadow-sm':'text-muted-foreground hover:text-primary')}>{ui(label)}</button>)}
      </nav>}
      {phone&&reportExport?<details className="rounded-lg border bg-card open:basis-full">
        <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium">{ui('Export')}</summary>
        <div className="border-t p-2 [&_button]:min-h-11">{reportExport}</div>
      </details>:reportExport}
    </div>
    {reportKind==='summary'&&!selection&&data&&!error&&<>
      <section aria-label={ui('Customer balances')} className="rounded-xl border bg-card p-3 sm:px-4">
        <h3 className="mb-2 text-sm font-semibold">{ui('Current unpaid balances · all dates')}</h3>
        <div className="grid grid-cols-2 gap-3">{[['Customer balances',data.overview?.pending_amount,'balances'],['Overdue balances',data.overview?.overdue_amount,'overdue']].map(([label,value,kind])=>
          <button key={kind} type="button" disabled={value==null} aria-label={ui('View details: {0}',ui(label))} className="min-h-11 min-w-0 rounded-lg bg-muted px-3 py-1.5 text-left hover:bg-secondary" onClick={()=>setSelection({kind,title:ui(label),metric:'balance'})}>
            <span className="block text-xs text-muted-foreground">{ui(label)}</span><strong className="block break-words text-sm tabular-nums">{value==null?'—':formatXAF(value)}</strong>
          </button>)}</div>
        <details open={showPending} className="mt-2 border-t" onToggle={event=>setShowPending(event.currentTarget.open)}>
          <summary className="min-h-11 cursor-pointer py-3 text-sm">{ui('Pending customer invoices & supplies')}</summary>
          {showPending&&<div className="space-y-2">
            {!viewOnly&&<Button variant="outline" size="sm" onClick={()=>navigate('/sales?tab=invoices')}>{ui('Manage invoices')}</Button>}
            <DataTable data={data.overview?.pending || []} onRowClick={row=>setSelection(saleSelection(row))}
              searchFields={['document_number','customer_name']} emptyMessage={ui('No pending customer balances.')}
              columns={[
                {key:'document_number',label:'Document'}, {key:'customer_name',label:'Customer'}, {key:'source',label:'Type'},
                {key:'due_date',label:'Due',render:value=>value
                  ? <span className={value<today?'font-medium text-red-600':''}>{formatDate(value)}</span> : ui('Not set')},
                {key:'balance',label:'Amount due',render:formatXAF,className:'text-right'},
                {key:'actions',label:'',sortable:false,render:(_value,row)=><Button type="button" size="sm" variant="outline"
                  aria-label={ui('View sale: {0}',row.document_number)} onClick={event=>{
                    event.stopPropagation();
                    setSelection(saleSelection(row));
                  }}>{ui('View sale')}</Button>},
                ...(!viewOnly?[{key:'invoice_id',label:'',sortable:false,render:(value,row)=><Button type="button" size="sm" variant="outline"
                  onClick={event=>{
                    event.stopPropagation();
                    navigate(value?'/sales/invoices/'+value:'/sales?tab=invoices&supply='+row.field_sale_id);
                  }}>{ui(value?'Open invoice':'Create invoice')}</Button>}]:[])
              ]}/>
          </div>}
        </details>
      </section>
      <details open={showTrend} className="rounded-xl border bg-card px-3 sm:px-4" onToggle={event=>setShowTrend(event.currentTarget.open)}>
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">{ui('Sales over time')}</summary>
        {showTrend&&<SalesVolumeChart daily={data.overview?.daily||[]} activeDaysOnly={data.overview?.active_days_only}/>}
      </details>
    </>}
    {validPeriod&&!error&&data&&<SalesReportExplorer data={data} period={period} today={today} kind={reportKind} selection={selection} onSelect={setSelection} loading={loading}/>}
    <LearnMore title={ui('Sales calculations')}><p>{ui('Posted invoices and Commercial supplies appear together. A Commercial supply posts immediately with its receipt photo. Each document is counted once; collecting cash later does not create another sale.')}</p></LearnMore>
  </section>;
}
