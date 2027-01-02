import React,{useEffect,useState} from 'react';
import {erp} from '@/api/erpClient';
import {readAll} from '@/lib/field-pos';
import {Link,useNavigate} from '@/lib/router';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import {ui,uiMessage} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {formatAccountingXAF,formatDate} from '@/lib/formatters';
import {dashboardInvoiceStatuses,dashboardSalesRows} from '@/lib/dashboard-sales';
import DataTable from '@/components/shared/DataTable';
import StatusBadge from '@/components/shared/StatusBadge';

export default function DashboardSalesDocuments({kind,from,to}) {
  useLocaleRender();
  const navigate=useNavigate(), phone=usePhoneLayout(), invoice=kind==='invoices';
  const documentPath=id=>(invoice?'/sales/invoices/':'/field-review/')+encodeURIComponent(id)+'?'+new URLSearchParams({scope:'posted',from,to});
  const dateKey=invoice?'invoice_date':'transaction_date';
  const [rows,setRows]=useState(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let active=true;
    setRows(null);setError('');
    const query={[dateKey]:{$gte:from,$lte:to},status:invoice?{$in:dashboardInvoiceStatuses}:'approved_posted'};
    readAll(invoice?erp.entities.Invoice:erp.entities.FieldSale,query,'-'+dateKey)
      .then(records=>{if(active)setRows(dashboardSalesRows(records,kind,from,to));})
      .catch(cause=>{if(active)setError(cause.message);});
    return ()=>{active=false;};
  },[kind,from,to,invoice,dateKey,attempt]);
  const columns=[
    {key:invoice?'invoice_number':'sale_number',label:ui(invoice?'Invoice':'Sale #'), ...(!phone && {render:(value,row)=><Link to={documentPath(row.id)} onClick={event=>event.stopPropagation()} className="font-medium text-primary underline">{value||row.id}</Link>})},
    {key:'customer_name',label:ui('Customer')},
    {key:dateKey,label:ui('Date'),render:formatDate},
    {key:'status',label:ui('Status'),render:value=>invoice?<StatusBadge status={value}/>:ui('Posted')},
    {key:'total',label:ui('Total'),render:formatAccountingXAF,className:'text-right'},
  ];
  return <section className="min-w-0 space-y-3">
    <header className="rounded-xl border bg-white p-4">
      <p className="text-sm font-semibold text-slate-800">{ui('Total including tax')}</p>
      <p className="my-1 break-words text-2xl font-bold tabular-nums">{rows?formatAccountingXAF(rows.reduce((sum,row)=>sum+(Number(row.total)||0),0)):'—'}</p>
      <p className="text-sm text-muted-foreground">{from===to?formatDate(from):formatDate(from)+' – '+formatDate(to)}</p>
      <p className="mt-1 text-xs text-muted-foreground">{ui(invoice?'Posted invoices including tax':'Posted Commercial supplies including tax')}</p>
    </header>
    {error?<p role="alert" className="text-sm text-red-700">{uiMessage(error)} <button type="button" className="min-h-11 underline" onClick={()=>setAttempt(n=>n+1)}>{ui('Retry')}</button></p>
      :!rows?<p role="status" className="text-sm text-muted-foreground">{ui('Loading sales.')}</p>
      :<DataTable stateKey={'gm-'+kind+'-'+from+'-'+to} columns={columns} data={rows}
        searchFields={[invoice?'invoice_number':'sale_number','customer_name']}
        onRowClick={row=>navigate(documentPath(row.id))}
        emptyMessage={ui('No records for these filters.')}/>}
  </section>;
}
