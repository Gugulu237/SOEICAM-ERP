import React, {useEffect, useState} from 'react';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {Button} from '@/components/ui/button';
import {businessDate} from '@/lib/business-date';
import {errorMessage, invokeFieldOps} from '@/lib/field-ops';
import {ui, uiMessage} from '@/lib/i18n';
import OutletReportCard from './OutletReportCard';

export default function OutletReportHistory({today=businessDate(), employeeId, locationId, reports, products, preview, canLoad, onEdit, refresh=0}) {
  const monthStart = today.slice(0,8) + '01';
  const [period,setPeriod] = useState({from:monthStart,to:today});
  const [status,setStatus]=useState('all'),[allPoints,setAllPoints]=useState(!locationId);
  const [result,setResult] = useState(null), [retry,setRetry] = useState(0);
  const {from,to} = period;
  const snapshot = !canLoad || (from===monthStart && to===today);
  const scope = JSON.stringify([employeeId,from,to,retry,refresh]);
  useEffect(()=>{
    if (snapshot) return;
    let active = true;
    invokeFieldOps({action:'outletReports',from,to,...(employeeId && {employeeId})}).then(({data})=>{
      if (data.error) throw Error(data.error);
      if (active) setResult({scope,reports:data.reports});
    }).catch(failure=>{if (active) setResult({scope,error:errorMessage(failure)});});
    return ()=>{active=false;};
  },[snapshot,scope,employeeId,from,to]);

  const current = snapshot ? {reports} : result?.scope===scope ? result : null;
  const visible = current?.reports?.filter(report=>(allPoints||!locationId||report.location_id===locationId)&&(status==='all'||report.status===status))
    .sort((a,b)=>(b.visit_date || '').localeCompare(a.visit_date || '') || (b.recorded_at || '').localeCompare(a.recorded_at || ''));
  return <section className="space-y-3">
    {canLoad && <AccountingPeriodPicker {...period} maxDate={today} onChange={setPeriod}/>}
    {locationId&&<label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={allPoints} onChange={e=>setAllPoints(e.target.checked)}/>{ui('Include all my reporting points')}</label>}
    <label className="block text-sm font-medium">{ui('Report status')}<select value={status} onChange={e=>setStatus(e.target.value)} className="ml-2 h-11 rounded-lg border px-2">{[['all','All reports'],['draft','Draft'],['submitted','Awaiting sales confirmation'],['returned','Returned for correction'],['reviewed','Confirmed']].map(([value,label])=><option key={value} value={value}>{ui(label)}</option>)}</select></label>
    {!current && <p role="status" className="text-sm">{ui('Loading reports...')}</p>}
    {current?.error && <p role="alert" className="text-sm text-red-700">{uiMessage(current.error)} <Button variant="ghost" onClick={()=>setRetry(n=>n+1)}>{ui('Retry')}</Button></p>}
    {visible?.length===0 && <p className="rounded-xl border bg-white p-6 text-sm text-slate-500">{ui('No reports match these dates and filters.')}</p>}
    {visible?.map(report=><OutletReportCard key={report.id} report={report} products={products} preview={preview} onEdit={report.employee_id===employeeId?onEdit:undefined}/>)}
  </section>;
}
