import {sortProductRows} from '@/lib/product-sorting';
import ProductSortSelect from '@/components/shared/ProductSortSelect';

/* localized-messages */
import { sourceMessage, uiMessage } from '@/lib/i18n';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import ProductThumb from '@/components/shared/ProductThumb';
import { invokeFieldOps, errorMessage, uploadReceipt } from '@/lib/field-ops';
import { OUTLET_ISSUES } from '@/server/domain/outlet-rules.js';
import {formatAccountingXAF,formatDate,formatQuantity} from '@/lib/formatters';
import {businessDate} from '@/lib/business-date';
import {outletName,reportStatusLabel} from '@/lib/outlet-report-labels';
import OutletReportCard from './OutletReportCard';

export default function OutletDailyReportForm({location,locations=[location],initialDate,initialReportId,archived=false,today=businessDate(),initialProductId,onLocationChange,onClose,onDone}){
  useInterfaceLanguage();
  const [point,setPoint]=useState(location.id),[date,setDate]=useState(initialDate||today);
  const [result,setResult]=useState(null),[reload,setReload]=useState(0),[busy,setBusy]=useState(false);
  const reportId=point===location.id&&date===initialDate?initialReportId:undefined;
  const scope=JSON.stringify([point,date,reload,reportId]);
  const choices=archived?[location]:locations;
  const dirty=useRef(false);
  const canLeave=()=>!busy&&(!dirty.current||window.confirm(ui('Discard your unsaved changes?')));
  const fixedReport=Boolean(archived||initialReportId);
  const change=(set,value)=>{if(!fixedReport&&canLeave()){dirty.current=false;set(value);}};
  const selectPoint=value=>{
    if(!choices.some(row=>row.id===value))return;
    change(id=>{setPoint(id);onLocationChange?.(id);},value);
  };
  const current=result?.scope===scope?result:null;
  const assigned=choices.some(row=>row.id===point);
  const valid=Boolean(assigned&&date&&date<=today&&(!archived||reportId));
  useEffect(()=>{
    if(!valid)return;
    let active=true;
    invokeFieldOps({action:'prepareOutletVisit',locationId:point,visitDate:date,...(reportId&&{reportId})}).then(({data})=>{
      if(data.error)throw Error(data.error);
      if(data.visitDate!==date||data.location?.id!==point||!Array.isArray(data.products)||(reportId&&data.report?.id!==reportId))throw Error('Could not load this point and report date.');
      if(active)setResult({scope,data});
    }).catch(failure=>{if(active)setResult({scope,error:errorMessage(failure)});});
    return ()=>{active=false;};
  },[valid,scope,date,point,reportId]);
  const prepared=current?.data,report=prepared?.report;
  return <Dialog open onOpenChange={open=>{if(!open&&canLeave())onClose();}}><DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto" onPointerDownOutside={event=>event.preventDefault()}>
    <DialogHeader><DialogTitle>{ui('Daily sales report')}</DialogTitle><DialogDescription>{fixedReport?outletName(location):ui('Select the customer branch and the day the sales took place.')}</DialogDescription></DialogHeader>
    <fieldset disabled={busy||fixedReport} className="grid min-w-0 gap-3 sm:grid-cols-2">
      <label className="min-w-0 space-y-1 text-sm font-medium">{ui('Assigned point of sale')}<select className="h-11 w-full rounded-md border bg-white px-2" value={point} onChange={e=>selectPoint(e.target.value)}>{choices.map(row=><option key={row.id} value={row.id}>{outletName(row)}</option>)}</select></label>
      <label className="space-y-1 text-sm font-medium">{ui('Report date')}<Input type="date" max={today} value={date} onChange={e=>change(setDate,e.target.value)}/></label>
    </fieldset>
    {!valid?<p role="alert">{ui(assigned?'Choose today or an earlier date.':'This branch is no longer assigned to you.')}</p>:!current?<p role="status">{ui('Loading report and deliveries...')}</p>:current.error?<p role="alert" className="text-red-700">{uiMessage(current.error)} <Button variant="outline" onClick={()=>setReload(n=>n+1)}>{ui('Retry')}</Button></p>:prepared.locked?<p role="status">{ui('Another hôtesse already started the closing report for this branch and day.')}</p>:report?.status==='submitted'?<OutletReportCard report={report} deliveries={prepared.historicalOnly?undefined:prepared.deliveries}/>:!prepared.products.length?<p className="rounded-xl border p-4">{ui('No confirmed supplies recorded here')}</p>:
      <DailyReportFields key={scope} location={prepared.location} products={prepared.products} historicalOnly={prepared.historicalOnly} deliveries={prepared.deliveries} visitDate={date} snapshotKey={prepared.snapshotKey} report={report} initialProductId={initialProductId} onDirty={()=>{dirty.current=true;}} onBusy={setBusy} onClose={()=>{if(canLeave())onClose();}} onDone={onDone}/>}
  </DialogContent></Dialog>;
}

export function DailyReportFields({location,products,deliveries=[],historicalOnly=false,visitDate,snapshotKey,report,initialProductId,onClose,onDone,onDirty=()=>{},onBusy=()=>{}}) {
  useInterfaceLanguage();
  const [sort,setSort]=useState('name');
  const [lines,setLines]=useState(()=>products.map(product=>{
    const saved=report?.lines?.find(line=>line.product_id===product.id);
    return {product_id:product.id,sold_quantity:String(saved?.sold_quantity??product.today_sold_quantity??0),
      damaged_quantity:String(saved?.damaged_quantity??0),quantity:saved?.quantity??'',observed_price:product.retail_price??saved?.observed_price??'',issue:saved?.issue||'none'};
  }));
  const [activeProduct, setActiveProduct] = useState(initialProductId || products[0]?.id || '');
  const isComplete = line => {
    if (!line) return false;
    const product = products.find(row => row.id === line.product_id);
    const valid = value => value !== '' && value != null && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 1e9;
    return Number(line.sold_quantity) >= Number(product.today_sold_quantity || 0) && [line.sold_quantity, line.damaged_quantity, line.quantity].every(valid) && Number(line.sold_quantity) + Number(line.damaged_quantity) <= product.opening_quantity && (Number(line.sold_quantity)>0 ? valid(line.observed_price) && Number(line.observed_price)>0 : line.observed_price === '' || line.observed_price == null || valid(line.observed_price));
  };
  const completed = lines.filter(isComplete).length;
  const [notes, setNotes] = useState(report?.notes||''), [files, setFiles] = useState(report?.proof_file_uris||[]), [uploading, setUploading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [feedback,setFeedback]=useState(report?.marketing_feedback||'');
  const [reason,setReason]=useState('');
  const correction=report?.status==='reviewed';
  const requestRef=useRef(null);
  const submitting = useRef(false);
  const patch = (id, values) => setLines(rows => rows.map(line => line.product_id === id ? { ...line, ...values } : line));
  const priced = lines.every(line => Number(line.sold_quantity) === 0 || Number(line.observed_price)>0);
  const total = lines.reduce((cents,line)=>cents+Math.round((Number(line.sold_quantity)||0)*(Number(line.observed_price)||0)*100),0)/100;
  const needsNotes = lines.some(line => {
    const product = products.find(row => row.id === line.product_id);
    return line.issue !== 'none' || Number(line.damaged_quantity) > 0 || (line.quantity !== '' && Math.abs(Number(line.quantity) - product.opening_quantity + Number(line.sold_quantity) + Number(line.damaged_quantity)) > 0.0005);
  });
  const upload = async file => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setError(sourceMessage("Choose a photo under 10 MB.")); return; }
    setUploading(true); onBusy(true); setError('');
    try { setFiles(rows => [...rows, '']); const uri = await uploadReceipt(file); setFiles(rows => [...rows.filter(Boolean), uri]); }
    catch (reason) { setFiles(rows => rows.filter(Boolean)); setError(errorMessage(reason)); }
    finally { setUploading(false); onBusy(false); }
  };
  const save=async draft=>{
    if(submitting.current||uploading||!products.length||(!draft&&(completed!==products.length||(needsNotes&&!notes.trim())))||(correction&&!reason.trim()))return;
    const payload={action:draft?'saveOutletVisitDraft':'submitOutletVisit',locationId:location.id,visitDate,snapshotKey,lines,notes,fileUris:files,marketingFeedback:feedback,
      ...(report&&{reportId:report.id,revision:Number(report.revision||0)}),...(reason.trim()&&{correctionReason:reason.trim()})};
    const fingerprint=JSON.stringify(payload);
    if(requestRef.current?.fingerprint!==fingerprint)requestRef.current={fingerprint,key:crypto.randomUUID()};
    submitting.current=true;setBusy(true);onBusy(true);setError('');
    try{
      const {data}=await invokeFieldOps({...payload,requestKey:requestRef.current.key});
      if(data.error||!data.report)throw Error(data.error||'Could not save this report.');
      onDone(data.report);
    }catch(failure){setError(errorMessage(failure));}
    finally{submitting.current=false;setBusy(false);onBusy(false);}
  };
  return <form className="space-y-5" onChange={onDirty} onSubmit={e=>{e.preventDefault();save(false);}}>
    <div className="sticky top-0 z-10 flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 border-b bg-white py-2">
      <strong className="min-w-0 break-words text-sm">{outletName(location)}</strong>
      {visitDate&&<time dateTime={visitDate} className="text-xs text-muted-foreground">{formatDate(visitDate)}</time>}
    </div>
    {report&&<div className="rounded-xl bg-slate-50 p-3 text-sm"><strong>{ui(reportStatusLabel(report.status))}</strong>{report.return_reason&&<p className="mt-1">{ui('Reason for return')} · {report.return_reason}</p>}</div>}
    {correction&&<label className="block text-sm font-medium">{ui('Reason for correction')}<Textarea required value={reason} maxLength={2000} onChange={e=>setReason(e.target.value)}/><span className="mt-1 block text-xs text-muted-foreground">{ui('The last confirmed amount remains in your earnings until management confirms the correction.')}</span></label>}
    <ProductSortSelect value={sort} onChange={setSort} disabled={busy||uploading} className="sm:max-w-xs"/><p className="text-xs font-medium text-slate-500">{completed}{ui(" of ")}{products.length}{ui(" products counted · Tap a photo to switch products.")}</p><div className="grid max-h-44 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-4">{sortProductRows(products,sort).map(product => { const done = isComplete(lines.find(line => line.product_id === product.id)); return <button type="button" key={product.id} disabled={busy || uploading} aria-pressed={activeProduct === product.id} onClick={() => setActiveProduct(product.id)} className={'flex min-h-12 min-w-0 items-center gap-2 rounded-lg border p-2 text-left text-xs leading-4 ' + (activeProduct === product.id ? 'border-slate-700 bg-slate-100 font-semibold text-foreground' : 'bg-card')}><ProductThumb product={product} size={32} /><span className="min-w-0 break-words">{product.name}{done && <span className="block font-medium text-emerald-700">{ui("Counted")}</span>}</span></button>; })}</div><fieldset disabled={busy || uploading} className="space-y-4">
      {lines.filter(line => line.product_id === activeProduct).map(line => { const product = products.find(row => row.id === line.product_id), arrivals=deliveries.flatMap(delivery=>(delivery.lines||[]).filter(row=>row.product_id===product.id).map(row=>({date:delivery.date,document:delivery.document_number,quantity:row.quantity,unit:row.unit}))), delivered=historicalOnly?report?.lines?.find(row=>row.product_id===line.product_id)?.delivered_to_branch_quantity:arrivals.reduce((sum,row)=>sum+row.quantity,0), expected = Math.round((product.opening_quantity - Number(line.sold_quantity) - Number(line.damaged_quantity)) * 1000) / 1000, variance = line.quantity === '' ? null : Math.round((Number(line.quantity) - expected) * 1000) / 1000;
        return <section key={line.product_id} className="space-y-3 rounded-xl border bg-card p-3 sm:p-4"><div className="flex items-center gap-3"><ProductThumb product={product} size={64} /><div><h3 className="text-sm font-semibold">{product.name}</h3><p className="text-xs text-muted-foreground">{[product.flavor,product.size].filter(Boolean).join(' · ')}</p><p className="mt-1 text-xs text-slate-500">{ui("Available: ")}<strong>{product.opening_quantity} {product.storage_unit || ui("units")}</strong></p></div></div>
          <details className="rounded-lg border px-3"><summary className="min-h-11 cursor-pointer py-3 text-xs font-semibold">{ui('Delivered to branch')} · {delivered==null?ui('Quantity unavailable'):[formatQuantity(delivered),product.unit_of_measure||product.storage_unit||ui('units')].join(' ')}<span className="ml-2 font-normal text-muted-foreground">{ui('Through {0}',formatDate(visitDate))}</span></summary><ul className="max-h-36 space-y-1 overflow-y-auto pb-2 text-xs">{arrivals.map((row,index)=><li key={index} className="flex justify-between gap-2"><span>{formatDate(row.date)} · {row.document}</span><strong>{formatQuantity(row.quantity)} {row.unit}</strong></li>)}</ul></details>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><label className="space-y-1 text-xs font-medium">{ui('Reported sold at branch')} *<span className="block text-muted-foreground">{formatDate(visitDate)}</span><Input type="number" min="0" max={product.opening_quantity} step="0.001" required value={line.sold_quantity} onChange={event => patch(line.product_id, { sold_quantity: event.target.value })} /></label><label className="space-y-1 text-xs font-medium">{ui("Closing stock count *")}<Input type="number" min="0" max="1000000000" step="0.001" required placeholder={ui("Count remaining")} value={line.quantity} onChange={event => patch(line.product_id, { quantity: event.target.value })} /></label><label className="col-span-2 space-y-1 text-xs font-medium sm:col-span-1">{ui(Number(line.sold_quantity)>0?"Retail price per unit *":"Retail price per unit")}<Input type="number" min={Number(line.sold_quantity)>0?"0.01":"0"} max="1000000000" step="0.01" required={Number(line.sold_quantity)>0} readOnly={['erp','report'].includes(product.price_source)} placeholder={ui('Actual retail price')} value={line.observed_price} onChange={event => patch(line.product_id, { observed_price: event.target.value })} />{product.price_source==='erp'&&<span className="block text-xs text-slate-500">{ui('ERP selling price')}</span>}</label></div>
          <details className="rounded-lg border bg-white p-3"><summary className="cursor-pointer text-xs font-medium text-slate-600">{ui("Damage or another concern")}</summary><div className="mt-3 grid grid-cols-2 gap-3"><label className="space-y-1 text-xs">{ui("Damaged / spoiled quantity")}<Input type="number" min="0" max={product.opening_quantity} step="0.001" required value={line.damaged_quantity} onChange={event => patch(line.product_id, { damaged_quantity: event.target.value })} /></label><label className="space-y-1 text-xs">{ui("Concern")}<select className="h-10 w-full rounded-md border bg-white px-2" value={line.issue} onChange={event => patch(line.product_id, { issue: event.target.value })}>{Object.entries(OUTLET_ISSUES).map(([value, label]) => <option key={value} value={value}>{ui(label)}</option>)}</select></label></div></details>
          <div className="flex flex-wrap justify-between gap-2 text-xs"><span className={expected < 0 ? 'text-red-700' : 'text-slate-500'}>{ui("Expected remaining: ")}{expected} {product.storage_unit || ui("units")}</span>{variance != null && <span className={variance ? 'font-medium text-slate-800' : 'text-emerald-700'}>{variance ? ui('Count difference') + ' ' + (variance > 0 ? '+' : '') + variance : ui("Stock count matches")}</span>}</div>
        </section>; })}
      {lines.some(line => line.product_id !== activeProduct && !isComplete(line)) && <Button type="button" variant="outline" onClick={() => { const next = lines.find(line => line.product_id !== activeProduct && !isComplete(line)); if (next) setActiveProduct(next.product_id); }}>{ui("Next product to count")}</Button>}
      <div className="rounded-xl border bg-card px-3 py-2.5"><p className="text-xs text-muted-foreground">{ui("Reported retail sales")}</p><p className="mt-1 text-xl font-bold tabular-nums text-foreground">{priced ? formatAccountingXAF(total) : ui("Enter a price for each product sold")}</p></div>
      <label className="block space-y-2 text-sm font-medium">{ui("Report notes")}{needsNotes ? ' *' : ui(" (optional)")}<Textarea required={needsNotes} value={notes} maxLength={2000} onChange={event => setNotes(event.target.value)} placeholder={ui("Explain any difference, spoilage or restocking need.")} /></label>
      <details open={Boolean(report?.marketing_feedback)} className="rounded-xl border px-3"><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">{ui("Customer feedback & marketing (optional)")}</summary><Textarea aria-label={ui("Customer feedback & marketing (optional)")} className="mb-3" value={feedback} maxLength={2000} onChange={event => setFeedback(event.target.value)} placeholder={ui("Product feedback, promotions, customer requests or display needs.")} /></details>
      <details className="rounded-xl border px-3"><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">{ui("Add photos (optional)")}{files.some(Boolean)&&" ("+files.filter(Boolean).length+")"}</summary><input type="file" accept="image/*" capture="environment" className="mb-3 block w-full text-xs" disabled={files.length >= 5} onChange={event => { upload(event.target.files?.[0]); event.target.value = ''; }} /><div className="mb-2 flex flex-wrap gap-2">{files.filter(Boolean).map((uri, index) => <button type="button" key={uri} className="rounded-lg border px-3 py-2 text-xs" onClick={() => setFiles(rows => rows.filter(value => value !== uri))}>{ui("Photo ")}{index + 1}{ui(" · Remove")}</button>)}</div></details>
    </fieldset>
      <p className="text-xs leading-5 text-slate-500">{ui("Management confirms this report for your sales bonus.")}{location.assigned_hotesse_ids?.length>1&&' '+ui("At a shared point, each worker earns credit for the units they reported during the day. You receive credit for any additional units in this closing report.")}</p>
      {uploading && <p role="status" className="text-sm">{ui("Uploading private photo…")}</p>}{error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{uiMessage(error)}</p>}
      <div className="flex flex-wrap justify-end gap-2 [&_button]:min-h-11"><Button type="button" variant="secondary" disabled={busy||uploading||!lines.length||(correction&&!reason.trim())} onClick={()=>save(true)}>{ui('Save draft')}</Button><Button type="button" variant="outline" disabled={busy || uploading} onClick={onClose}>{ui("Cancel")}</Button><Button type="submit" disabled={busy || uploading || !lines.length || completed !== products.length || (needsNotes&&!notes.trim()) || (correction&&!reason.trim())}>{busy ? ui("Submitting…") : ui("Submit daily report")}</Button></div>
    </form>;
}
