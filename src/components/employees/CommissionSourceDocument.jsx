import React,{useEffect,useState} from 'react';
import {ui,uiMessage} from '@/lib/i18n';
import {invokeFieldOps,errorMessage} from '@/lib/field-ops';
import {formatAccountingXAF} from '@/lib/formatters';

export default function CommissionSourceDocument({sourceEntryId,from,to,commercialId,onClose}){
  const [document,setDocument]=useState(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  useEffect(()=>{
    let live=true;setError('');setDocument(null);
    invokeFieldOps({action:'customerCommissions',sourceEntryId,from,to,...(commercialId?{commercialId}:{})}).then(({data})=>{
      if(data?.error||data?.document?.id!==sourceEntryId)throw Error(data?.error||'Could not verify the commission document.');
      if(live)setDocument(data.document);
    }).catch(failure=>{if(live)setError(errorMessage(failure));});
    return ()=>{live=false;};
  },[sourceEntryId,from,to,commercialId,retry]);
  return <article className="space-y-3 rounded-lg border bg-white p-4" aria-label={ui('Commission source document')}>
    <header className="flex items-center justify-between gap-3"><h4 className="font-semibold">{document?.document_number||ui('Commission source document')}</h4>
      <button type="button" className="min-h-11 text-sm text-primary" onClick={onClose}>{ui('Close details')}</button></header>
    {error?<p role="alert">{uiMessage(error)} <button onClick={()=>setRetry(retry+1)}>{ui('Retry')}</button></p>:!document?<p role="status">{ui('Loading...')}</p>:<>
      <p className="text-sm">{document.customer_name} · {document.original_date}{document.location_name&&' · '+document.location_name}</p>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">{[
        [ui('Person making the sale'),document.salesperson_name||'—'],[ui('Receipt reference'),document.receipt_reference||'—'],
        [ui('Net sales'),formatAccountingXAF(document.original_net)],[ui('Tax'),formatAccountingXAF(document.original_total-document.original_net)],
        [ui('With tax'),formatAccountingXAF(document.original_total)],
      ].map(([key,value])=><div key={key}><dt className="text-xs text-muted-foreground">{key}</dt><dd>{value}</dd></div>)}</dl>
      {document.lines.length>0&&<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Product','Quantity','Unit price','Total'].map(key=><th key={key} className="p-2">{ui(key)}</th>)}</tr></thead>
        <tbody>{document.lines.map(row=><tr key={row.id} className="border-t"><td className="p-2">{row.product_name}</td><td>{row.quantity} {row.unit}</td><td>{formatAccountingXAF(row.unit_price)}</td><td>{formatAccountingXAF(row.total)}</td></tr>)}</tbody></table></div>}
      {document.is_reversal&&<div className="rounded-lg border p-3 text-sm"><h5 className="font-semibold">{ui('Reversal')} · {document.adjustment_reference}</h5>
        <p>{document.date} · {formatAccountingXAF(document.net)}</p>{document.adjustment_reason&&<p>{document.adjustment_reason}</p>}</div>}
    </>}
  </article>;
}
