'use client';
import React,{useEffect,useState} from 'react';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import DataTable from '@/components/shared/DataTable';
import {Button} from '@/components/ui/button';
import {invokeFieldOps} from '@/lib/field-ops';
import {ui,uiMessage} from '@/lib/i18n';
import {formatDate,formatDateTime,formatQuantity} from '@/lib/formatters';
import {Link,useNavigate} from '@/lib/router';
import {usePageState} from '@/lib/navigation-context';

function OutputList({outputs}) {
  return <ul className="space-y-1">{outputs.map(output=><li key={output.id}>{output.product_name} · {formatQuantity(output.quantity)} {output.unit||ui('units')}</li>)}</ul>;
}

export default function AssemblyHistory({latest=false}) {
  const [period,setPeriod]=usePageState('posted-assembly-history:period',{from:'',to:''});
  const [data,setData]=useState(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  const navigate=useNavigate();
  useEffect(()=>{
    let active=true;
    setData(null);setError('');
    invokeFieldOps({action:'assemblyBatchHistory',latest,from:period.from,to:period.to})
      .then(result=>{if(active)setData(result.data);})
      .catch(failure=>{if(active)setError(failure.message);});
    return ()=>{active=false;};
  },[latest,period.from,period.to,retry]);
  const title=ui(latest?'Latest posted assembly':'Assembly history');
  const batchLink=batch=>'/manufacturing/'+encodeURIComponent(batch.order_id);
  return <section aria-label={title} className={latest?'rounded-xl border bg-card p-4':'space-y-4'}>
    <h2 className="text-lg font-semibold">{title}</h2>
    {!latest&&<fieldset><legend className="mb-2 text-sm font-medium">{ui('Build date')}</legend><AccountingPeriodPicker {...period} allowOpen onChange={setPeriod}/></fieldset>}
    {error?<p role="alert" className="mt-2 text-sm text-red-700">{uiMessage(error)} <Button size="sm" variant="outline" onClick={()=>setRetry(n=>n+1)}>{ui('Retry')}</Button></p>:!data?<p role="status" className="mt-2 text-sm text-muted-foreground">{ui('Loading production history...')}</p>:latest?(
      data.batch?<div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><strong>{ui('Batch')} {data.batch.batch_number}</strong><p className="mb-2 text-xs text-muted-foreground">{ui('Posted')} {formatDateTime(data.batch.posted_at)}</p><div className="text-sm"><OutputList outputs={data.batch.outputs}/></div></div>
        <Button asChild variant="outline"><Link to={batchLink(data.batch)}>{ui('View batch details')}</Link></Button>
      </div>:<p className="mt-2 text-sm text-muted-foreground">{ui('No posted assemblies yet.')}</p>
    ):<DataTable stateKey="posted-assembly-history" defaultSort={{column:'posted_at',direction:'desc'}} searchFields={['batch_number','products']} onRowClick={row=>navigate(batchLink(row))} data={data.batches.map(batch=>({...batch,id:batch.order_id,products:batch.outputs.map(o=>o.product_name).join(' ')}))} emptyMessage={ui('No posted assemblies in this period.')} columns={[
      {key:'batch_number',label:ui('Batch'),render:(value,row)=><Link className="font-medium text-primary underline" to={batchLink(row)} onClick={event=>event.stopPropagation()}>{value}</Link>},
      {key:'posted_at',label:ui('Posted'),render:formatDateTime},
      {key:'production_date',label:ui('Build date'),render:formatDate},
      {key:'products',label:ui('Finished products'),render:(_,row)=><OutputList outputs={row.outputs}/>},
    ]}/>}
  </section>;
}
