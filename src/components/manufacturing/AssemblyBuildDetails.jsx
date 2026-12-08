'use client';
import React,{useEffect,useState} from 'react';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {Link} from '@/lib/router';
import {traceBatch} from '@/lib/traceability';
import {invokeFieldOps} from '@/lib/field-ops';
import MobileBatchTrace from '@/components/quality/MobileBatchTrace';
import AssemblyCorrectionForm from './AssemblyCorrectionForm';
import {Button} from '@/components/ui/button';
import {ui,uiMessage} from '@/lib/i18n';
import {formatQuantity,formatAccountingXAF,formatDate,formatDateTime} from '@/lib/formatters';

export default function AssemblyBuildDetails({order}) {
  const phone=usePhoneLayout(),{user}=useCurrentUser();
  const canCorrect=String(user?.role || '').toLowerCase()==='admin';
  const [batch,setBatch]=useState(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
  const [editing,setEditing]=useState(false),[saved,setSaved]=useState(false);
  const [traceOpen,setTraceOpen]=useState(false),[trace,setTrace]=useState(null),[traceError,setTraceError]=useState(''),[traceReload,setTraceReload]=useState(0);
  useEffect(()=>{
    let active=true;
    setBatch(null);setError('');
    invokeFieldOps({action:'assemblyBatchHistory',orderId:order.id}).then(({data})=>{
      if(active)setBatch(data.batch);
    }).catch(failure=>{if(active)setError(failure.message);});
    return ()=>{active=false;};
  },[order.id,reload]);
  const printedNumber=batch?.batch_number;
  useEffect(()=>{
    if(!phone||!traceOpen||!printedNumber||!order.product_id)return;
    let active=true;
    setTrace(null);setTraceError('');
    traceBatch(printedNumber,order.product_id).then(data=>{if(active)setTrace(data);})
      .catch(failure=>{if(active)setTraceError(failure.message);});
    return ()=>{active=false;};
  },[phone,traceOpen,printedNumber,order.product_id,traceReload,reload]);
  function savedCorrection(){
    setEditing(false);setSaved(true);setReload(value=>value+1);
  }
  return <div className="space-y-4">
    <Link className="inline-block py-2 text-sm font-semibold text-primary underline" to="/manufacturing?section=assembly-history">{ui('Assembly history')}</Link>
    {saved&&<p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-900">{ui('Assembly correction saved.')}</p>}
    {error?<p role="alert" className="text-red-700">{uiMessage(error)} <Button variant="outline" size="sm" onClick={()=>setReload(n=>n+1)}>{ui('Retry')}</Button></p>:!batch?<p role="status">{ui('Loading assembly details...')}</p>:<>
      <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-6">
        <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-xl font-semibold">{ui('Batch')} {batch.batch_number}</h1><p className="mt-1 text-sm text-green-800">{ui('Finished products released for sale')}</p></div>
          {canCorrect&&!editing&&<Button variant="outline" onClick={()=>{setSaved(false);setEditing(true);}}>{ui('Edit Batch')}</Button>}
        </header>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          {[[ui('Build date'),formatDate(batch.production_date)],[ui('Posted'),formatDateTime(batch.posted_at)],[ui('Recorded by'),batch.posted_by],[ui('Finished stock location'),batch.warehouse_name],[ui('Carrying value'),formatAccountingXAF(batch.outputs.reduce((sum,o)=>sum+Number(o.total_cost || 0),0))],[ui('Build notes'),batch.notes]].filter(([,value])=>value).map(([label,value])=><div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="break-words font-medium">{value}</dd></div>)}
        </dl>
        {batch.correction_revision>0&&<div className="rounded-lg border p-3 text-sm"><strong>{ui('Last correction')}</strong><p>{formatDateTime(batch.corrected_at)} {batch.corrected_by}</p><p>{batch.correction_reason}</p></div>}
      </section>
      {canCorrect&&editing&&<AssemblyCorrectionForm orderId={order.id} onCancel={()=>setEditing(false)} onSaved={savedCorrection}/>}
      {batch.outputs.map(output=>{
        const materials=batch.materials.filter(m=>m.order_id===output.id);
        return <section key={output.id} className="space-y-3 rounded-xl border bg-card p-4 sm:p-6">
          <h2 className="font-semibold">{output.product_name} · {formatQuantity(output.quantity)} {output.unit}</h2>
          <p className="text-sm text-muted-foreground">{[output.order_number,output.expiry_date&&ui('Expiry')+' '+formatDate(output.expiry_date),formatAccountingXAF(output.total_cost)].filter(Boolean).join(' · ')}</p>
          <table className="mobile-table-cards w-full text-left text-sm"><thead><tr>{['Component','Quantity consumed','Carrying value'].map(label=><th className="p-2" key={label}>{ui(label)}</th>)}</tr></thead>
            <tbody>{materials.map(m=><tr key={m.id} className="border-t"><th className="p-2 font-medium">{m.material_name}{m.method&&<span className="block text-xs font-normal text-muted-foreground">{ui(m.method==='automatic_packaging'?'Automatic packaging':'Actual material used')}</span>}</th><td data-label={ui('Quantity consumed')} className="p-2">{formatQuantity(m.quantity)} {m.unit}</td><td data-label={ui('Carrying value')} className="p-2">{formatAccountingXAF(m.cost)}</td></tr>)}</tbody>
          </table>
          <Link className="text-sm text-primary underline" to={'/traceability?batch='+encodeURIComponent(batch.batch_number || '')+'&product='+encodeURIComponent(output.product_id || '')}>{ui('Trace batch')}</Link>
        </section>;
      })}
      {phone&&printedNumber&&<details open={traceOpen} className="rounded-xl border bg-card p-4" onToggle={event=>setTraceOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer text-sm font-semibold">{ui('History and traceability')} · {order.product_name}</summary>
        {traceOpen&&<MobileBatchTrace data={trace||{backward:{order}}} lot={trace?.lot||{lot_number:printedNumber,product_name:order.product_name,expiry_date:order.expiry_date}} loading={!trace&&!traceError} error={traceError} onRetry={()=>setTraceReload(n=>n+1)} onBack={()=>{setTraceOpen(false);}}/>}
      </details>}
      <div className="flex flex-wrap gap-4 text-sm text-primary underline"><Link to="/manufacturing?section=build">{ui('Build assemblies')}</Link><Link to="/inventory">{ui('Open inventory')}</Link></div>
    </>}
  </div>;
}
