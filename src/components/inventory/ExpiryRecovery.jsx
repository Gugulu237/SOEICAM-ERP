import React,{useEffect,useRef,useState} from 'react';
import {useLocaleRender} from '@/lib/localization';
import { ui,uiMessage } from '@/lib/i18n';
import { formatNumber,formatXAF,formatDate } from '@/lib/formatters';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle } from '@/components/ui/dialog';

async function call(body,query) {
  const response=await fetch('/api/inventory/recovery'+(query?'?'+new URLSearchParams(query):''),body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
  const data=await response.json();if(!response.ok)throw Error(data.error || 'Recovery could not load');return data;
}
function DisposalHistory({workspace}) {
  const [open,setOpen]=useState(false),[period,setPeriod]=useState({from:'',to:''}),[retry,setRetry]=useState(0);
  const [result,setResult]=useState(null);
  useEffect(()=>{
    if(!open)return;
    let active=true;
    setResult(null);
    call(null,{view:'disposals',...period}).then(data=>{if(active)setResult(data);})
      .catch(error=>{if(active)setResult({error:error.message});});
    return ()=>{active=false;};
  },[open,period,workspace,retry]);
  return <details className="rounded-lg border bg-white p-4" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-semibold">{ui('Disposal history')}</summary>
    {open&&<div className="mt-3 space-y-2"><AccountingPeriodPicker {...period} allowOpen onChange={setPeriod}/>
      {!result?<p role="status">{ui('Loading...')}</p>:result.error?<p role="alert">{uiMessage(result.error)} <Button size="sm" variant="outline" onClick={()=>setRetry(value=>value+1)}>{ui('Retry')}</Button></p>:
        result.history.length?result.history.map(row=><div key={row.id} className="border-t py-2 text-xs"><time className="mr-2 text-slate-500" dateTime={row.date}>{formatDate(row.date)}</time><strong>{row.reference} · {row.product_name}</strong><p>{formatNumber(row.quantity,3)} {row.unit} · {ui('Loss')}: {formatXAF(row.content_and_packaging_loss)} · {ui('Packaging recovered')}: {formatXAF(row.recovered_value)} · {row.actor}</p>{row.recovered?.length>0 && <p className="text-slate-500">{ui(row.packaging_quantity_basis)}</p>}<p className="text-slate-500">{row.journal_number || ui('Zero carrying value — no additional loss journal')}</p></div>):<p className="text-sm text-slate-500">{ui('No records found')}</p>}
    </div>}
  </details>;
}

export default function ExpiryRecovery({onSaved,mode='accounting'}) {
  useLocaleRender();
  const accounting=mode==='accounting';
  const [data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[form,setForm]=useState(null),[saving,setSaving]=useState(false),[notice,setNotice]=useState('');
  const busy=useRef(false);
  const load=async()=>{setLoading(true);try{setData(await call());setError('');}catch(e){setError(e.message);}finally{setLoading(false);}};
  useEffect(()=>{let active=true;call().then(value=>{if(active)setData(value);}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[]);
  const edit=(key,value)=>setForm(previous=>({...previous,[key]:value}));
  const save=async()=>{
    if(busy.current)return;busy.current=true;setSaving(true);setError('');
    try{const result=await call({...form,action:'post',balanceId:form.lot.id,fingerprint:form.lot.fingerprint,lot:undefined,recoveries:form.recoveries.map(r=>({productId:r.productId,quantity:r.quantity,value:r.value}))});setNotice(ui('Disposal recorded. Loss: {0}. Recovered packaging: {1}, awaiting warehouse receipt and quality inspection.',formatXAF(result.content_and_packaging_loss),formatXAF(result.recovered_value)));setForm(null);await load();onSaved?.();}
    catch(e){setError(e.message);}finally{busy.current=false;setSaving(false);}
  };
  const release=(lot,receive=false)=>{setError('');setForm({release:!receive,receive,lot,quantity:String(lot.quantity),reference:'',inspectionConfirmed:false});};
  const valueRecovery=lot=>{setError('');setForm({valuing:true,lot,value:'0',reference:'',inspectionConfirmed:false});};
  const saveRelease=async()=>{
    if(busy.current)return;busy.current=true;setSaving(true);setError('');
    try{await call({action:form.valuing?'value_exchange_packaging':form.receive?'receive':'release',balanceId:form.lot.id,quantity:form.receive?form.quantity:undefined,value:form.valuing?form.value:undefined,reference:form.reference,inspectionConfirmed:form.inspectionConfirmed,reuseApproved:form.reuseApproved,warehouseId:form.warehouseId});setForm(null);setNotice(ui(form.valuing?'Exchange packaging valuation recorded.':form.receive?'Recovered packaging received. It remains on hold for quality inspection.':'Recovered packaging released after inspection.'));await load();onSaved?.();}
    catch(e){setError(e.message);}finally{busy.current=false;setSaving(false);}
  };
  if(loading && !data)return <p role="status" className="p-4 text-sm">{ui('Loading expired stock...')}</p>;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold">{ui(accounting?'Expired stock & packaging recovery':'Packaging receipts & inspection')}</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-slate-500">{ui(accounting?'Record expired contents as a loss and recovered packaging separately. Warehouse receipt and quality inspection are required before reuse.':'Count the recovered packaging received from accounting treatment, then request quality inspection before reuse.')}</p></div><Button size="sm" variant="outline" disabled={loading} onClick={load}>{ui('Refresh')}</Button></div>
    {error && !form && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">{uiMessage(error)}<Button className="ml-2" size="sm" variant="outline" onClick={load}>{ui('Retry')}</Button></p>}{notice && <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    {accounting && <div className="overflow-x-auto rounded-lg border bg-white"><table className="mobile-table-cards w-full text-left text-sm"><caption className="sr-only">{ui('Expired finished-product lots at the factory')}</caption><thead className="bg-slate-50 text-xs text-slate-500"><tr>{['Item / lot','Location','Expired on','Quantity','Carrying value','Action'].map(label=><th scope="col" key={label} className="px-3 py-2">{ui(label)}</th>)}</tr></thead><tbody>{data?.lots.map(lot=><tr key={lot.id} className="border-t"><td data-label={ui("Item / lot")} className="px-3 py-3"><strong className="block">{lot.product_name}</strong><span className="text-xs text-slate-500">{lot.lot_number}</span></td><td data-label={ui("Location")} className="px-3 py-3">{lot.warehouse_name}</td><td data-label={ui("Expired on")} className="px-3 py-3">{lot.expiry_date}</td><td data-label={ui("Quantity")} className="px-3 py-3 tabular-nums">{formatNumber(lot.quantity,3)} {lot.unit}</td><td data-label={ui("Carrying value")} className="px-3 py-3 tabular-nums">{formatXAF(lot.total_value)}</td><td data-label={ui("Action")} className="px-3 py-3">{data.can_post && <Button size="sm" variant="outline" onClick={()=>{setError('');setForm({lot,requestKey:crypto.randomUUID(),quantity:String(lot.quantity),warehouseId:data.locations[0]?.id || '',lossAccountId:'',reference:'',reason:'',inspectionConfirmed:false,recoveries:[]});}}>{ui('Dispose / recover')}</Button>}</td></tr>)}</tbody></table>{!data?.lots.length && <p className="p-5 text-sm text-slate-500">{ui('No expired finished stock awaiting disposal at the factory.')}</p>}</div>}
    {!accounting && !data?.held.length && <p className="rounded-xl border bg-white p-5 text-sm text-slate-500">{ui('No recovered packaging awaiting receipt or inspection.')}</p>}
    {!!data?.held.length && <section className="rounded-lg border bg-white p-4"><h3 className="mb-2 text-sm font-semibold">{ui('Recovered packaging')}</h3>{data.held.map(lot=>{
      const received=!lot.receipt_required||lot.received_at;
      const status=!received?'Awaiting warehouse receipt':lot.disposition&&!lot.valued_at?'Awaiting accounting valuation':lot.disposition==='salvage'?'Recycling / salvage':'Awaiting quality inspection';
      return <div key={lot.id} className="flex flex-wrap items-center justify-between gap-3 border-t py-3 text-sm"><div>{lot.product_name} · {formatNumber(lot.quantity,3)} {lot.unit}<p className="text-xs text-slate-500">{lot.warehouse_name} · {ui(status)}{accounting&&lot.valued_at?` · ${formatXAF(lot.value)}`:''}</p></div>
        {accounting&&received&&lot.disposition&&!lot.valued_at&&data.can_value&&<Button size="sm" onClick={()=>valueRecovery(lot)}>{ui('Value recovered packaging')}</Button>}
        {!accounting&&!received&&data.can_receive&&<Button size="sm" onClick={()=>release(lot,true)}>{ui('Receive packaging')}</Button>}
        {!accounting&&received&&data.can_release&&(!lot.disposition||lot.disposition==='reuse_review'&&lot.valued_at)&&<Button size="sm" variant="outline" onClick={()=>release(lot)}>{ui('Inspect & release')}</Button>}
      </div>;
    })}</section>}
    {accounting&&data&&<DisposalHistory workspace={data}/>}
    <Dialog open={!!form} onOpenChange={open=>{if(!open && !busy.current){setForm(null);setError('');}}}><DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto" onEscapeKeyDown={e=>{if(saving)e.preventDefault();}} onPointerDownOutside={e=>{if(saving)e.preventDefault();}}><DialogHeader><DialogTitle>{form?.valuing?ui('Value recovered packaging'):form?.receive?ui('Receive recovered packaging'):form?.release?ui('Inspect recovered packaging'):ui('Record expired stock disposal')}</DialogTitle><DialogDescription>{form?.lot.product_name} · {form?.lot.lot_number}</DialogDescription></DialogHeader>{form && <fieldset disabled={saving} className="space-y-4">
      {form.receive && <label className="block space-y-1 text-sm">{ui('Quantity physically received')} ({form.lot.unit})<Input type="number" min="0.001" step="0.001" value={form.quantity} onChange={e=>edit('quantity',e.target.value)}/></label>}
      {form.valuing&&<label className="block space-y-1 text-sm">{ui('Supported recovery value (XAF)')}<Input type="number" min="0" step="0.01" max={form.lot.valuation_ceiling??undefined} value={form.value} onChange={e=>edit('value',e.target.value)}/>{form.lot.valuation_ceiling!=null&&<span className="text-xs text-muted-foreground">{ui('Packaging cost limit')}: {formatXAF(form.lot.valuation_ceiling)}</span>}</label>}
      {form.release&&<><label className="block space-y-1 text-sm">{ui('Packaging destination')}<select value={form.warehouseId||''} onChange={e=>edit('warehouseId',e.target.value)} className="h-10 w-full rounded-md border bg-white px-2"><option value="">{ui('Choose location')}</option>{data.locations.filter(w=>w.warehouse_type==='packaging').map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label><label className="flex items-start gap-2 text-xs leading-5"><input type="checkbox" className="mt-1" checked={form.reuseApproved===true} onChange={e=>edit('reuseApproved',e.target.checked)}/>{ui('Food-contact reuse approval is documented in the evidence reference.')}</label></>}
      {!form.release && !form.receive && !form.valuing && <><div className="grid gap-3 sm:grid-cols-2"><label className="space-y-1 text-sm">{ui('Expired finished-product quantity')} ({form.lot.unit})<Input type="number" min="0.001" step="0.001" max={form.lot.quantity} value={form.quantity} onChange={e=>edit('quantity',e.target.value)}/></label><label className="space-y-1 text-sm">{ui('Loss expense account')}<select value={form.lossAccountId} onChange={e=>edit('lossAccountId',e.target.value)} className="h-10 w-full rounded-md border bg-white px-2"><option value="">{ui('Choose an account')}</option>{data.accounts.map(a=><option key={a.id} value={a.id}>{a.account_number} · {a.name}</option>)}</select></label></div>
      <p className="rounded-md bg-slate-50 p-3 text-xs text-slate-600">{ui('The remaining carrying value is recorded as loss after allocating any verified packaging value. Zero-value customer returns do not create a second loss. Selling prices are never used to value a loss.')}</p>
      <section className="space-y-3"><div className="flex items-center justify-between"><h3 className="text-sm font-semibold">{ui('Packaging physically recovered')}</h3><Button size="sm" variant="outline" onClick={()=>edit('recoveries',[...form.recoveries,{productId:'',quantity:'',value:'0'}])} disabled={form.recoveries.length>=20}>{ui('Add packaging')}</Button></div>{form.recoveries.map((row,index)=><div key={index} className="grid gap-2 rounded-md border p-3 sm:grid-cols-[2fr_1fr_1fr_auto]"><label className="text-xs">{ui('Packaging item')}<select aria-label={ui('Recovered packaging item')} value={row.productId} onChange={e=>edit('recoveries',form.recoveries.map((r,i)=>i===index?{...r,productId:e.target.value}:r))} className="h-10 w-full rounded-md border bg-white px-2"><option value="">{ui('Choose packaging')}</option>{data.packaging.map(p=><option key={p.id} value={p.id}>{p.name} ({p.unit})</option>)}</select></label>{[['quantity','Quantity recovered'],['value','Allocated value (XAF)']].map(([field,label])=><label key={field} className="text-xs">{ui(label)}<Input type="number" min="0" step={field==='quantity'?'0.001':'0.01'} value={row[field]} onChange={e=>edit('recoveries',form.recoveries.map((r,i)=>i===index?{...r,[field]:e.target.value}:r))}/></label>)}<Button className="self-end" size="sm" variant="ghost" onClick={()=>edit('recoveries',form.recoveries.filter((_,i)=>i!==index))}>{ui('Remove')}</Button></div>)}{!!form.recoveries.length && <label className="block text-sm">{ui('Packaging destination')}<select value={form.warehouseId} onChange={e=>edit('warehouseId',e.target.value)} className="mt-1 h-10 w-full rounded-md border bg-white px-2"><option value="">{ui('Choose location')}</option>{data.locations.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}</section>
      <label className="block space-y-1 text-sm">{ui('Disposal reason')}<Input value={form.reason} onChange={e=>edit('reason',e.target.value)}/></label></>}
      <label className="block space-y-1 text-sm">{ui(form.valuing?'Valuation evidence reference':form.receive?'Warehouse receipt reference':'Inspection / disposal evidence reference')}<Input value={form.reference} onChange={e=>edit('reference',e.target.value)}/></label><label className="flex items-start gap-2 text-xs leading-5"><input type="checkbox" className="mt-1" checked={form.inspectionConfirmed} onChange={e=>edit('inspectionConfirmed',e.target.checked)}/>{form.valuing?ui('I confirmed the usable or realizable value and its supporting evidence.'):form.receive?ui('I counted the recovered packaging and confirm the full quantity was physically received.'):form.release?ui('I inspected this packaging and confirm it meets the company requirements for reuse.'):ui('I physically verified the disposed contents and recovered packaging quantities, and the evidence supports any carrying value allocated to recovery.')}</label>
      {error && <p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}<Button disabled={saving || !form.inspectionConfirmed} onClick={form.valuing||form.release||form.receive?saveRelease:save}>{saving?ui('Saving...'):form.valuing?ui('Confirm valuation'):form.receive?ui('Confirm warehouse receipt'):form.release?ui('Release packaging'):ui('Record disposal & recovery')}</Button>
    </fieldset>}</DialogContent></Dialog>
  </div>;
}
