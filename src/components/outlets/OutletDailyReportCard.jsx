
/* localized-messages */
import { uiMessage } from '@/lib/i18n';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {needsLegacySalesConfirmation} from '@/server/domain/outlet-rules.js';
import ProductThumb from '@/components/shared/ProductThumb';
import {outletName,reportStatusLabel} from '@/lib/outlet-report-labels';
import {formatDate,formatDateTime,formatQuantity,formatAccountingXAF} from '@/lib/formatters';
import { receiptUrl, errorMessage } from '@/lib/field-ops';

export default function OutletDailyReportCard({ report, deliveries, preview, onReview, onReturn, onEdit }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const [expanded, setExpanded] = useState(false), [notes, setNotes] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const daily = report.report_type === 'daily_sales';
  const needsPrice = line => daily && Number(line.sold_quantity)>0 && !(Number(line.observed_price)>0);
  const missing = (report.lines||[]).filter(needsPrice);
  const [prices,setPrices]=useState({});
  const ready=missing.every(line=>Number(prices[line.product_id])>0 && Number(prices[line.product_id])<=1e9);
  const legacy = needsLegacySalesConfirmation(report);
  const canReview = onReview && (report.status==='submitted'||legacy);
  const retail = report.report_type === 'retail_sale';
  const delivery = report.report_type === 'delivery_shelf_check';
  const request=useRef(null);
  const decide=async action=>{
    if(busy||preview)return;
    setBusy(true);setError('');
    const amounts=missing.map(line=>({product_id:line.product_id,price:prices[line.product_id]}));
    const revision=Number(report.revision||0),key=JSON.stringify([action,revision,notes,amounts]);
    if(request.current?.key!==key)request.current={key,id:crypto.randomUUID()};
    try{
      if(action==='return')await onReturn(report.id,notes,revision,request.current.id);
      else await onReview(report.id,notes,amounts,revision,request.current.id);
      setNotes('');
    }catch(failure){setError(errorMessage(failure));}finally{setBusy(false);}
  };
  const proof = async uri => { try { window.open(await receiptUrl(uri), '_blank', 'noopener,noreferrer'); } catch (failure) { setError(errorMessage(failure)); } };
  return <article className="rounded-2xl border bg-white p-4 sm:p-5"><button type="button" className="flex w-full flex-wrap items-start justify-between gap-3 text-left" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}><div><p className="text-[10px] font-semibold uppercase tracking-wider text-rose-700">{retail ? ui('Retail sales update') : delivery ? ui("Shelf count after delivery") : ui("Daily units sold & closing stock")} / {report.visit_date}{retail && ' · '+new Date(report.recorded_at).toLocaleTimeString()}</p><h3 className="mt-2 text-sm font-semibold">{outletName(report)}</h3><p className="mt-1 text-xs text-slate-500">{report.employee_name} / {report.lines?.length || 0}{ui(" products")}{delivery && ' / ' + report.delivery_number}</p>{(!daily||legacy)&&<p className="mt-2 text-[11px] text-blue-800">{ui(legacy?"Sales prices needed":"Informational report / No accounting posting")}</p>}</div><span className={'rounded-full px-3 py-1 text-xs font-medium ' + (report.status === 'reviewed' ? 'bg-emerald-50 text-emerald-800' : report.has_concerns ? 'bg-slate-50 text-slate-800' : 'bg-slate-100 text-slate-600')}>{daily?ui(reportStatusLabel(report.status)):report.status === 'reviewed' ? ui("Reviewed") : report.has_concerns ? ui("Needs follow-up") : ui("Submitted")}</span></button>
    {daily&&report.status==='returned'&&report.return_reason&&<p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm"><strong>{ui('Reason for return')}</strong> · {report.return_reason}</p>}
    {daily&&onEdit&&!preview&&['draft','returned','reviewed'].includes(report.status)&&<Button type="button" className="mt-3" variant="outline" onClick={()=>onEdit(report)}>{ui(report.status==='reviewed'?'Correct confirmed report':report.status==='draft'?'Continue draft':'Revise report')}</Button>}
    {expanded && <div className="mt-4 space-y-4 border-t pt-4">{(report.lines || []).map(line => <section key={line.product_id} className="rounded-xl bg-slate-50 p-4"><div className="flex items-center gap-3"><ProductThumb product={{ id: line.product_id, name: line.product_name, image_url: line.image_url }} size={50} /><div><h4 className="text-sm font-semibold">{line.product_name}</h4><p className="mt-1 text-xs text-slate-500">{line.unit}{line.quantity === 0 ? ui(" / Stock-out") : ''}</p></div></div><dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">{(retail ? [[ui('Available before sale'),line.opening_quantity],[ui('Units sold now'),line.sold_quantity],[ui('Reported remaining'),line.quantity]] : delivery ? [[ui("Supplied in delivery"), line.supplied_quantity], [ui("Counted on shelves"), line.quantity], [ui("Estimate before check"), line.expected_closing]] : [...(line.delivered_to_branch_quantity!=null||deliveries?[[ui('Delivered to branch')+' · '+ui('Through {0}',formatDate(report.visit_date)),line.delivered_to_branch_quantity??deliveries.flatMap(d=>d.lines).filter(row=>row.product_id===line.product_id).reduce((sum,row)=>sum+row.quantity,0)]]:[]),[ui("Available for the day"), line.opening_quantity], [ui('Reported sold at branch')+' · '+formatDate(report.visit_date), line.sold_quantity], [ui("Damaged / spoiled"), line.damaged_quantity], [ui("Expected remaining"), line.expected_closing], [ui("Counted remaining"), line.quantity], [ui("Count difference"), line.variance]]).map(([label, value]) => <div key={label}><dt className="text-slate-500">{label}</dt><dd className="mt-1 font-semibold text-slate-900">{value ?? '-'}</dd></div>)}</dl>{daily && Number(line.sold_quantity)>0 && (needsPrice(line) && canReview ? <label className="mt-3 block text-xs font-medium">{ui("Retail price per unit *")}<Input type="number" className="mt-1 max-w-44" min="0.01" max="1000000000" step="0.01" disabled={busy||preview} value={prices[line.product_id]??''} onChange={event=>setPrices({...prices,[line.product_id]:event.target.value})}/></label> : Number(line.observed_price)>0 && <p className="mt-2 text-xs">{ui('Retail price per unit')} · {formatAccountingXAF(line.observed_price)}</p>)}{line.batches?.length > 0 && <div className="mt-3 space-y-1 text-xs text-slate-500">{line.batches.map((batch, i) => <p key={i}>{ui("Batch ")}{batch.lot_number || ui("not recorded")}: {batch.quantity} {line.unit}{batch.expiry_date ? ' / Expires ' + batch.expiry_date : ''}</p>)}</div>}</section>)}
      {report.notes && <div><h4 className="text-xs font-semibold">{ui("Stock notes")}</h4><p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{report.notes}</p></div>}{report.marketing_feedback && <div className="rounded-xl bg-blue-50 p-3"><h4 className="text-xs font-semibold text-blue-900">{ui("Customer feedback & marketing")}</h4><p className="mt-1 whitespace-pre-wrap text-sm text-blue-900">{report.marketing_feedback}</p></div>}
      {!delivery && report.sales_total != null && <p className="text-xs text-slate-500">{ui("Reported retail sales")} · {formatAccountingXAF(report.sales_total)}</p>}
      {daily&&report.status!=='reviewed'&&report.last_confirmed?.sales_total!=null&&<p className="rounded-lg bg-emerald-50 p-3 text-xs"><strong>{ui('Previously confirmed sales')}</strong> · {formatAccountingXAF(report.last_confirmed.sales_total)}</p>}
      {daily&&onReview&&report.commission_allocations?.length>1&&<div className="space-y-1 text-sm"><h4 className="font-semibold">{ui("Sales by employee")}</h4>{report.commission_allocations.map(row=><p key={row.employee_id}>{row.employee_name} · {formatAccountingXAF(row.sales_total)}</p>)}</div>}
      <div className="flex flex-wrap gap-2">{(report.proof_file_uris || []).map((uri, index) => <Button key={uri} size="sm" variant="outline" onClick={() => proof(uri)}>{ui("Photo ")}{index + 1}</Button>)}</div>
      {report.status === 'reviewed' && <p className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-900">{ui("Reviewed")}{report.review_notes ? ' / ' + report.review_notes : ''}</p>}
      {report.sales_confirmation_notes && <p className="text-xs text-slate-600">{ui('Management feedback')} · {report.sales_confirmation_notes}</p>}
      {daily&&Boolean(report.revision_history?.length)&&<details className="rounded-xl border p-3"><summary className="cursor-pointer text-sm font-semibold">{ui('Report revision history')}</summary>
        <ol className="mt-3 space-y-3">{[...report.revision_history].reverse().map((event,index)=><li className="border-l-2 pl-3 text-xs" key={event.revision??index}>
          <p className="font-semibold">{ui(reportStatusLabel(event.to_status))} · {event.actor_name||event.actor_id}</p>
          <p className="text-muted-foreground">{formatDateTime(event.at)}</p>{event.reason&&<p className="my-1 whitespace-pre-wrap">{event.reason}</p>}
          {event.before&&event.after&&<details className="mt-2"><summary className="cursor-pointer">{ui('Compare report values')}</summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">{[[ui('Before'),event.before],[ui('After'),event.after]].map(([label,entry])=><div key={label}><p className="font-semibold">{label}</p>{(entry.lines||[]).map(line=><p key={line.product_id}>{line.product_name||line.product_id} · {ui('Units sold')} {formatQuantity(line.sold_quantity)} · {ui('Closing stock count')} {line.quantity??'—'}{line.observed_price!=null&&<> · {formatAccountingXAF(line.observed_price)}</>}</p>)}{entry.sales_total!=null&&<p>{ui('Reported retail sales')} · {formatAccountingXAF(entry.sales_total)}</p>}</div>)}</div>
          </details>}</li>)}</ol></details>}
      {canReview && <div className="space-y-3"><label className="block text-xs font-medium">{ui("Management feedback")}<Textarea className="mt-2" maxLength={2000} disabled={busy} value={notes} onChange={event => setNotes(event.target.value)} /></label><Button size="sm" disabled={busy || preview || !ready} onClick={()=>decide('review')}>{busy ? ui("Saving...") : ui(daily?"Confirm reported sales":"Mark reviewed")}</Button>{onReturn&&daily&&report.status==='submitted'&&<Button type="button" variant="outline" className="ml-2" disabled={preview||busy||!notes.trim()} onClick={()=>decide('return')}>{ui('Return for correction')}</Button>}
        {onReturn&&daily&&report.status==='submitted'&&<p className="text-xs text-muted-foreground">{ui('Enter a reason when returning a report.')}</p>}<p className="text-[11px] text-slate-500">{ui(daily?"Confirmed daily sales count toward the employee’s bonus.":"Review acknowledges this report. It does not post money or adjust stock.")}</p></div>}
    </div>}{error && <p role="alert" className="mt-3 text-sm text-red-700">{uiMessage(error)}</p>}
  </article>;
}
