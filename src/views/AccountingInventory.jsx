import ReportExport from '@/components/shared/ReportExport';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import { auditDocument, stockDocument } from '@/lib/report-models';
import { loadReportPages } from '@/lib/report-pages';
import StockAdjustmentDialog from '@/components/inventory/StockAdjustmentDialog';
import InventoryAdjustmentTreatment from '@/components/inventory/InventoryAdjustmentTreatment';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { canAdjustInventory } from '@/lib/inventory-adjustment-access';
import { usePhoneLayout } from '@/hooks/usePhoneLayout';

/* localized-messages */
import { uiMessage } from '@/lib/i18n';

/* localized-interface */
import { getLocale, ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { erp } from '@/api/erpClient';
import { Link, useSearchParams } from '@/lib/router';
import { businessDate } from '@/lib/business-date';
import { AUDIT_STATUSES, countVariance, auditTotals } from '@/lib/inventory-audit';
import { STOCK_COUNT_OFFSET_CHANGED, STOCK_COUNT_OFFSET_LABEL, STOCK_COUNT_OFFSET_SETUP, STOCK_COUNT_SURPLUS_POLICY, validStockCorrectionAccount } from '@/lib/inventory-adjustment-treatment.js';
import { csvText } from '@/lib/warehouse-workspace';
import PageHeader from '@/components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RefreshCw, ClipboardCheck, Download } from 'lucide-react';

const AdjustmentHistory=lazy(()=>import('@/components/inventory/AdjustmentHistory'));
const selectStyle = 'h-10 rounded-md border bg-white px-3 text-sm';
const qty = n => Number(n || 0).toLocaleString(getLocale(), { maximumFractionDigits: 3 });
const money = n => Number(n || 0).toLocaleString(getLocale(), { maximumFractionDigits: 2 }) + ' XAF';
const dateTime = value => value ? new Date(value).toLocaleString() : '';
async function call(action, body = {}) { const { data } = await erp.functions.invoke('fieldOps', { action, ...body }); if (data.error) throw Error(data.error); return data; }
function exportRows(name, rows) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + csvText(rows)], { type: 'text/csv;charset=utf-8;' })), link = document.createElement('a');
  link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function Status({ value }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
 return <span className={`inline-flex rounded-full px-2 py-1 text-xs font-semibold ${['posted', 'matched'].includes(value) ? 'bg-green-100 text-green-800' : value === 'cancelled' ? 'bg-slate-100 text-slate-600' : 'bg-slate-100 text-slate-900'}`}>{AUDIT_STATUSES[value] || value}</span>; }

export default function AccountingInventory() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
  const phone=usePhoneLayout();

  const {role,principalRole,employee,allowedModules}=useCurrentUser();
  const canAdjust=canAdjustInventory(principalRole||role,employee,allowedModules);
  const [showAdjust,setShowAdjust]=useState(false),[adjustmentVersion,setAdjustmentVersion]=useState(0);
  const [params, setParams] = useSearchParams(), auditId = params.get('audit') || '',adjustmentsView=params.get('view')==='adjustments';
  useEffect(()=>{if(canAdjust&&params.get('product'))setShowAdjust(true);},[canAdjust,params]);
  const [workspace, setWorkspace] = useState(null), [detail, setDetail] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [warehouse, setWarehouse] = useState(params.get('warehouse')||''), [search, setSearch] = useState(''), [selected, setSelected] = useState([]), [stockPage, setStockPage] = useState(1), [historyQuery, setHistoryQuery] = useState({from:'',to:'',page:1});
  const [title, setTitle] = useState('Inventory count ' + businessDate()), [movement, setMovement] = useState(null);
  const inFlight = useRef(false), retry = useRef(null);
  const refresh = useCallback(async () => { const result = await call('inventoryAuditWorkspace', { page:1 }); setWorkspace(result); }, []);
  const loadDetail = useCallback(async id => { const result = await call('inventoryAuditDetail', { auditId: id }); setDetail(result); }, []);
  useEffect(() => { if(adjustmentsView)return; let active = true; setLoading(true); setError(''); call('inventoryAuditWorkspace', { page:1 }).then(data => { if (active) setWorkspace(data); }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [adjustmentsView]);
  useEffect(() => { let active = true; setDetail(null); setError(''); if (auditId) call('inventoryAuditDetail', { auditId }).then(data => { if (active) setDetail(data); }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, [auditId]);
  const perform = async (action, payload) => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    const key = JSON.stringify([action, payload]);
    if (retry.current?.key !== key) retry.current = { key, requestKey: crypto.randomUUID() };
    try {
      const data = await call(action, { ...payload, requestKey: retry.current.requestKey }); retry.current = null;
      setDetail({ audit: data.audit, stale: [], history: [] }); setSelected([]);
      if (auditId !== data.audit.id) setParams({ audit: data.audit.id });
      await Promise.all([refresh(), loadDetail(data.audit.id)]).catch(e => setError('Saved successfully. Refresh to reload the latest details: ' + e.message));
    } catch (e) { setError(e.message); }
    finally { inFlight.current = false; setBusy(false); }
  };
  const filtered = useMemo(() => (workspace?.rows || []).filter(r => (!warehouse || r.warehouse_id === warehouse) && (!search.trim() || `${r.product_name} ${r.sku} ${r.lot_number} ${r.batch_number}`.toLowerCase().includes(search.trim().toLowerCase()))), [workspace, warehouse, search]);
  const pageRows = filtered.slice((stockPage - 1) * 50, stockPage * 50);
  return <div className="space-y-5">
    {canAdjust && showAdjust && <StockAdjustmentDialog open productId={params.get('product')||''} warehouseId={warehouse} itemGroup={params.get('filter')||''} onOpenChange={value=>{setShowAdjust(value);if(!value&&params.get('product')){const next=new URLSearchParams(params);next.delete('product');setParams(next,{replace:true});}}} onSaved={()=>{setAdjustmentVersion(n=>n+1);if(!adjustmentsView)refresh().catch(e=>setError(e.message));}}/>}
    {phone?<header className="space-y-3"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h1 className="text-xl font-bold">{ui(adjustmentsView?'Quantity adjustments':'Inventory count review')}</h1><p className="mt-1 text-xs text-slate-500">{ui('Accounting controls for physical stock, variances and inventory value.')}</p></div><details className="relative shrink-0"><summary className="flex min-h-11 cursor-pointer list-none items-center rounded-full border bg-white px-3 text-xs font-semibold text-primary">{ui('Tools')}</summary><div className="absolute right-0 z-20 mt-2 grid w-60 gap-2 rounded-[22px] border bg-white p-3 shadow-lg">{canAdjust&&<Button variant="outline" onClick={()=>setParams(adjustmentsView?{}:{view:'adjustments'})}>{ui(adjustmentsView?'Inventory count review':'Adjustment history')}</Button>}<Button variant="outline" asChild><Link to="/accounting">{ui('Accounting')}</Link></Button></div></details></div>{canAdjust&&<Button className="min-h-11 rounded-full" onClick={()=>setShowAdjust(true)}>{ui('Adjust quantity')}</Button>}</header>:<PageHeader title={ui("Inventory Audit & Adjustments")} subtitle={ui("Accounting controls for physical stock, variances and inventory value.")} actions={<>{canAdjust && <><Button onClick={()=>setShowAdjust(true)}>{ui("Adjust quantity")}</Button><Button variant="outline" onClick={()=>setParams(adjustmentsView?{}:{view:'adjustments'})}>{ui(adjustmentsView?'Inventory count review':'Adjustment history')}</Button></>}<Button variant="outline" asChild><Link to="/accounting">{ui("Accounting")}</Link></Button></>} />}
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{uiMessage(error)}<Button variant="outline" size="sm" className="ml-3" disabled={busy} onClick={() => { setError(''); Promise.all([refresh(), ...(auditId ? [loadDetail(auditId)] : [])]).catch(e => setError(e.message)); }}>{ui("Reload saved data")}</Button></div>}
    {adjustmentsView ? canAdjust ? <Suspense fallback={<p role="status">{ui('Loading adjustments...')}</p>}><AdjustmentHistory refreshKey={adjustmentVersion}/></Suspense> : <p role="alert">{ui('Stock adjustments are managed in Accounting by top administrators.')}</p> : auditId ? detail && workspace ? <CountDetail key={`${detail.audit.id}:${detail.audit.revision}`} detail={detail} workspace={workspace} busy={busy} perform={perform} back={() => setParams({})} reload={() => loadDetail(auditId).catch(e => setError(e.message))} /> : <p role="status">{error ? ui("The count could not be loaded.") : ui("Loading count...")}</p> : <>
      <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">{ui("Accountants prepare physical counts. An independent General Manager approves variances, and only top administrators can post stock adjustments. Stock and accounting entries post together; changed lots must be recounted.")}</div>
      <div className="grid gap-3 sm:grid-cols-3">{[[ui("Book value in view"), money(filtered.reduce((n, r) => n + Number(r.book_value || 0), 0))], [ui("Stock lots in view"), filtered.length], [ui("Held / expired lots"), filtered.filter(r => r.qc_status !== 'approved' || r.expiry_date && r.expiry_date < businessDate()).length]].map(([label, value]) => <div key={label} className="rounded-lg border bg-white p-4"><p className="text-sm text-slate-500">{label}</p><p className="text-xl font-semibold">{value}</p></div>)}</div>
      <section className="rounded-lg border bg-white p-4">
        <div className="mb-4 flex flex-wrap gap-3"><select aria-label={ui("Warehouse for inventory audit")} className={selectStyle} value={warehouse} onChange={e => { setWarehouse(e.target.value); setSelected([]); setStockPage(1); }}><option value="">{ui("All warehouses — choose one to count")}</option>{workspace?.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}{w.is_active === false ? ui(" (inactive)") : ''}</option>)}</select><Input aria-label={ui("Search inventory lots")} placeholder={ui("Search item, code or lot...")} value={search} className="max-w-xs" onChange={e => { setSearch(e.target.value); setStockPage(1); }} /><Button variant="outline" disabled={busy || loading} onClick={() => refresh().catch(e => setError(e.message))}><RefreshCw size={15} className="mr-2" />{ui("Refresh stock")}</Button></div>
        <div className="mb-4"><ReportExport disabled={!workspace || loading || busy || !!error} getReport={()=>stockDocument(filtered,workspace.warehouses.find(w=>w.id===warehouse)?.name,search)}/></div>
        <div className="mb-3 flex flex-wrap items-center gap-3"><Button variant="outline" disabled={!warehouse || busy} onClick={() => setSelected(filtered.filter(r => !r.issue).slice(0, 100).map(r => r.balance_id))}>{ui("Select first 100 matching lots")}</Button><Button variant="ghost" disabled={!selected.length || busy} onClick={() => setSelected([])}>{ui("Clear selection")}</Button><span className="text-sm text-slate-500">{selected.length}{ui(" selected")}</span></div>
        {loading ? <p role="status">{ui("Loading inventory...")}</p> : <div className="overflow-x-auto"><table className="mobile-table-cards w-full text-sm"><thead className="bg-slate-50"><tr><th className="p-2 text-left">{ui("Select / item")}</th><th className="p-2 text-left">{ui("Warehouse / lot")}</th><th className="p-2 text-left">{ui("Condition")}</th><th className="p-2 text-right">{ui("Book quantity")}</th><th className="p-2 text-right">{ui("Book value")}</th><th className="p-2">{ui("History")}</th></tr></thead><tbody>{pageRows.map(r => <tr key={r.balance_id} className="border-b"><td data-label={ui("Select / item")} className="p-2"><label className="flex items-center gap-2"><input type="checkbox" aria-label={ui("Count {0} lot {1}", r.product_name, r.lot_number || 'unlabelled')} disabled={!warehouse || busy || !!r.issue || selected.length >= 100 && !selected.includes(r.balance_id)} checked={selected.includes(r.balance_id)} onChange={e => setSelected(e.target.checked ? [...selected, r.balance_id] : selected.filter(id => id !== r.balance_id))} />{r.product_name}</label><p className="text-xs text-slate-500">{r.sku}</p>{r.issue && <p className="text-xs text-red-700">{r.issue}</p>}</td><td data-label={ui("Warehouse / lot")} className="p-2">{r.warehouse_name || r.warehouse_id}<p className="text-xs text-slate-500">{r.lot_number || ui("No lot label")}</p></td><td data-label={ui("Condition")} className="p-2 capitalize">{r.qc_status}<p className={r.expiry_date < businessDate() ? 'text-xs text-red-700' : 'text-xs text-slate-500'}>{r.expiry_date ? ui("Expiry {0}", r.expiry_date) : ''}</p></td><td data-label={ui("Book quantity")} className="p-2 text-right">{qty(r.book_quantity)} {r.unit}</td><td data-label={ui("Book value")} className="p-2 text-right whitespace-nowrap">{money(r.book_value)}</td><td data-label={ui("History")} className="p-2"><Button variant="ghost" size="sm" onClick={() => setMovement(r)}>{ui("Movements")}</Button></td></tr>)}{!pageRows.length && <tr><td colSpan={6} className="p-6 text-center text-slate-500">{ui("No stock lots match this view.")}</td></tr>}</tbody></table></div>}
        <div className="mt-3 flex items-center justify-between text-sm"><span>{filtered.length}{ui(" lots · Page ")}{stockPage}{ui(" of ")}{Math.max(1, Math.ceil(filtered.length / 50))}</span><div className="flex gap-2"><Button size="sm" variant="outline" disabled={stockPage <= 1} onClick={() => setStockPage(stockPage - 1)}>{ui("Previous lots")}</Button><Button size="sm" variant="outline" disabled={stockPage * 50 >= filtered.length} onClick={() => setStockPage(stockPage + 1)}>{ui("Next lots")}</Button></div></div>
        <div className="mt-5 flex flex-wrap items-end gap-3 border-t pt-4"><div className="min-w-64 flex-1"><Label htmlFor="count-title">{ui("Count title / purpose")}</Label><Input id="count-title" disabled={busy} value={title} onChange={e => setTitle(e.target.value)} /></div><Button disabled={busy || !selected.length || !warehouse || title.trim().length < 5} onClick={() => perform('inventoryAuditStart', { title, balanceIds: selected })}><ClipboardCheck size={16} className="mr-2" />{busy ? ui("Working...") : ui("Start physical count")}</Button></div>
        <p className="mt-2 text-xs text-slate-500">{ui("Count up to 100 selected lots from one warehouse. Existing zero-balance lots can be counted. Register unrecorded items or batches through receiving/production first so valuation and traceability are preserved.")}</p>
      </section>
      <CountHistory workspace={workspace} query={historyQuery} onChange={setHistoryQuery} busy={busy||loading||!!error} onOpen={id=>setParams({audit:id})}/>
    </>}
    {movement && <MovementHistory row={movement} close={() => setMovement(null)} />}
  </div>;
}


function CountHistory({workspace,query,onChange,busy,onOpen}) {
  const fr=useInterfaceLanguage()==='fr';
  const [response,setResponse]=useState(null),[retry,setRetry]=useState(0),[valid,setValid]=useState(true);
  const initial=query.page===1&&!query.from&&!query.to;
  useEffect(()=>{
    if(!workspace||initial)return;
    let active=true;
    call('inventoryAuditWorkspace',{...query,historyOnly:true})
      .then(data=>{if(active)setResponse({workspace,query,retry,data});})
      .catch(error=>{if(active)setResponse({workspace,query,retry,error:error.message});});
    return ()=>{active=false;};
  },[workspace,query,retry,initial]);
  const result=response?.workspace===workspace&&response?.query===query&&response.retry===retry?response:null;
  const history=initial?workspace:result?.data;
  const report=async()=>{
    const audits=await loadReportPages(page=>call('inventoryAuditWorkspace',{from:query.from,to:query.to,page,historyOnly:true}),'audits');
    return {title:'Inventory count history',metadata:[['Opened from',query.from||'—'],['Opened through',query.to||'—']],
      notes:['Stock changes when an approved count is posted.'],
      sections:[{title:'Count history',columns:['Count','Warehouse','Opened','Count date','Counter','Status','Revision','Counted lots','Total lots',{label:'Shortage value',type:'money'},{label:'Surplus value',type:'money'},'Journal'],
        rows:audits.map(a=>[a.title,a.warehouse_name,a.created_at?businessDate(new Date(a.created_at)):'',a.count_date,a.counter_name,a.status,a.revision,a.totals.counted,a.totals.lines,a.totals.shortage_value,a.totals.surplus_value,a.journal_number||''])}]};
  };
  return <section className="space-y-3 rounded-lg border bg-white p-4">
    <h2 className="font-semibold">{ui('Count history & approvals')}</h2>
    <p className="text-xs text-muted-foreground">{fr?'Filtrer par date d’ouverture de l’inventaire.':'Filter by the date the count was opened.'}</p>
    <AccountingPeriodPicker from={query.from} to={query.to} allowOpen onChange={range=>onChange({...range,page:1})} onValidityChange={setValid}/>
    <ReportExport disabled={!history||busy||!valid} getReport={report}/>
    {result?.error?<p role="alert">{uiMessage(result.error)} <Button variant="outline" onClick={()=>setRetry(n=>n+1)}>{ui('Retry')}</Button></p>
      :!history?<p role="status">{ui('Loading...')}</p>
      :<>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-50"><tr>
          <th className="p-2 text-left">{ui('Count / warehouse')}</th><th className="p-2 text-left">{ui('Prepared by')}</th>
          <th className="p-2 text-left">{ui('Status')}</th><th className="p-2 text-right">{ui('Shortage value')}</th><th className="p-2 text-right">{ui('Surplus value')}</th><th/>
        </tr></thead><tbody>{history.audits.map(a=><tr key={a.id} className="border-b">
          <td className="p-2">{a.title}<p className="text-xs text-slate-500">{a.warehouse_name} · {a.count_date} · {a.totals.counted}/{a.totals.lines}{ui(' lots counted')}</p>
            {a.created_at&&businessDate(new Date(a.created_at))!==a.count_date&&<p className="text-xs text-slate-500">{fr?'Ouvert le ':'Opened '}{businessDate(new Date(a.created_at))}</p>}</td>
          <td className="p-2">{a.counter_name}</td><td className="p-2"><Status value={a.status}/></td>
          <td className="p-2 text-right">{money(a.totals.shortage_value)}</td><td className="p-2 text-right">{money(a.totals.surplus_value)}</td>
          <td className="p-2"><Button variant="outline" size="sm" onClick={()=>onOpen(a.id)}>{ui('Open count')}</Button></td>
        </tr>)}</tbody></table></div>
        {!history.audits.length&&<p className="py-4 text-sm text-slate-500">{fr?'Aucun inventaire ouvert sur cette période.':'No counts were opened during this period.'}</p>}
        <div className="flex items-center justify-between text-sm"><span>{history.total}{ui(' counts · Page ')}{query.page}</span><div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={query.page<=1||busy} onClick={()=>onChange({...query,page:query.page-1})}>{ui('Previous counts')}</Button>
          <Button size="sm" variant="outline" disabled={!history.has_more||busy} onClick={()=>onChange({...query,page:query.page+1})}>{ui('Next counts')}</Button>
        </div></div>
      </>}
  </section>;
}

export function CountDetail({ detail, workspace, busy, perform, back, reload }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const a = detail.audit, editable = workspace.role === 'admin' || a.created_by === workspace.user_id;
  const initial = { purpose: a.purpose===undefined?(a.status==='draft'&&editable?'':'operating'):a.purpose, correctionAccountId:a.correction_account_id||'', correctionConfirmed:a.correction_confirmed===true, rows: a.rows.map(r => ({ balance_id: r.balance_id, counted_quantity: r.counted_quantity ?? '', reason: r.reason || '' })), evidenceReference: a.evidence_reference || '', lossAccountId: a.loss_account_id || '', gainAccountId: a.gain_account_id || '' };
  const [form, setForm] = useState(initial), [note, setNote] = useState('');
  const dirty = JSON.stringify(initial) !== JSON.stringify(form), draft = a.status === 'draft' && editable, stale = detail.stale.length > 0;
  const correctionAccounts=workspace.accounts.filter(account=>validStockCorrectionAccount(account));
  const correctionAccount=correctionAccounts.find(account=>account.id===form.correctionAccountId);
  const treatmentReady=form.purpose==='operating'||form.purpose==='opening_correction'&&!!correctionAccount&&form.correctionConfirmed;
  const canReview = workspace.role === 'admin' && !a.makers.includes(workspace.user_id) && a.status === 'submitted';
  const rows = a.rows.map((r, i) => { try { return { ...r, ...(form.rows[i].counted_quantity === '' ? { counted_quantity: null, difference: null, value_difference: null } : countVariance(r, form.rows[i].counted_quantity)) }; } catch { return { ...r, counted_quantity: null, difference: null, value_difference: null, input_error: true }; } });
  const totals = auditTotals(rows);
  const operatingValue=form.purpose==='operating'&&!a.managed_location;
  const needsLoss=operatingValue&&totals.shortage_value>0,needsGain=operatingValue&&totals.surplus_value>0;
  const offsetAccount=workspace.offset_account,offsetAccountId=form.gainAccountId||form.lossAccountId;
  const offsetReady=!(needsLoss||needsGain)||!!offsetAccount&&(!needsLoss||form.lossAccountId===offsetAccount.id)&&(!needsGain||form.gainAccountId===offsetAccount.id);
  const approvedOffsetReady=offsetReady&&(!needsGain||a.approved_treatment?.surplus_offset_policy===STOCK_COUNT_SURPLUS_POLICY);
  const savedOffsets=[...new Set([a.loss_account_id,a.gain_account_id].filter(Boolean))].map(id=>a.approved_plan?.find(line=>line.account_id===id)?.account_name||(offsetAccount?.id===id?offsetAccount.name:id));
  const action = name => perform(name, { auditId: a.id, revision: a.revision, ...(['inventoryAuditApprove', 'inventoryAuditReturn', 'inventoryAuditRecount', 'inventoryAuditCancel'].includes(name) ? { note } : {}) });
  const changeRow = (i, key, value) => setForm(f => ({ ...f, rows: f.rows.map((r, index) => index === i ? { ...r, [key]: value } : r) }));
  const leave = callback => { if (!dirty || window.confirm(ui("Discard unsaved count changes?"))) callback(); };
  const exportCount = () => exportRows(`${a.id}.csv`, [[ui("SOEICAM inventory count"), a.title, a.status], ['Warehouse', a.warehouse_name, 'Snapshot', a.snapshot_at], ['Counter', a.counter_name, 'Evidence', a.evidence_reference], ['Item', 'Code', 'Lot', 'Expiry', 'QC', 'Unit', ui("Book quantity"), ui("Physical count"), 'Variance', ui("Value change XAF"), 'Reason'], ...a.rows.map(r => [r.product_name, r.sku, r.lot_number, r.expiry_date, r.qc_status, r.unit, r.book_quantity, r.counted_quantity, r.difference, r.value_difference, r.reason]), [], ['History', 'Actor', 'At', 'Note'], ...detail.history.map(h => [h.action, h.user_name, h.created_date, h.reason])]);
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold">{a.title}</h2><p className="text-sm text-slate-500">{a.warehouse_name} · {a.counter_name}{ui(" · Snapshot ")}{dateTime(a.snapshot_at)}</p><p className="text-xs text-slate-400">{a.id}{ui(" · Revision ")}{a.revision}</p></div><Status value={a.status} /></div>
    <div className="flex flex-wrap gap-2 print:hidden"><Button variant="outline" disabled={busy} onClick={() => leave(back)}>{ui("All inventory counts")}</Button><Button variant="outline" disabled={busy} onClick={() => leave(reload)}>{ui("Reload count")}</Button><ReportExport disabled={busy || dirty} getReport={()=>auditDocument(a,detail.history,detail.stale)}/><Button variant="outline" disabled={busy || dirty} onClick={exportCount}><Download size={15} className="mr-2" />{ui("Export saved count / sheet")}</Button></div>
    {dirty && <p role="status" className="text-sm text-slate-800">{ui("Unsaved count changes. Save before submitting, exporting or posting.")}</p>}
    {stale && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{ui("Stock or configuration changed after the snapshot. Recount before submission or posting.")}<ul className="list-disc pl-5">{detail.stale.map((s, i) => <li key={i}>{s}</li>)}</ul></div>}
    {a.managed_location && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">{ui("This location has paired delivery manifests. Counts record findings for Distribution; this workspace cannot adjust its quantities independently.")}</p>}
    {a.review_note && <p className="rounded-lg border bg-white p-3 text-sm"><strong>{ui("GM review:")}</strong> {a.review_note}</p>}
    <div className="grid gap-3 sm:grid-cols-3">{[[ui("Lots counted"), `${totals.counted} / ${totals.lines}`], ['Shortage', money(totals.shortage_value)], ['Surplus', money(totals.surplus_value)]].map(([label, value]) => <div key={label} className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">{label}</p><p className="text-lg font-semibold">{value}</p></div>)}</div>
    <fieldset disabled={busy || !draft} className="min-w-0 space-y-4">
      <div className="overflow-x-auto rounded-lg border bg-white"><table className="mobile-table-cards w-full text-sm"><thead className="bg-slate-50"><tr><th className="p-3 text-left">{ui("Item / lot / condition")}</th><th className="p-3 text-right">{ui("System quantity")}</th><th className="p-3 text-left">{ui("Physical quantity")}</th><th className="p-3 text-right">{ui("Variance / value")}</th><th className="p-3 text-left">{ui("Reason for variance")}</th></tr></thead><tbody>{rows.map((r, i) => <tr key={r.balance_id} className="border-t"><td data-label={ui("Item / lot / condition")} className="p-3">{r.product_name}<p className="text-xs text-slate-500">{r.lot_number || ui("No lot")} · {r.qc_status}{r.expiry_date ? ' · Expiry ' + r.expiry_date : ''}</p></td><td data-label={ui("System quantity")} className="p-3 text-right">{qty(r.book_quantity)} {r.unit}</td><td data-label={ui("Physical quantity")} className="p-3"><Input aria-label={ui("Physical count {0} {1}", r.product_name, r.lot_number)} type="number" min="0" step="0.001" className="w-32" value={form.rows[i].counted_quantity} onChange={e => changeRow(i, 'counted_quantity', e.target.value)} /><span className="text-xs text-slate-500">{r.unit}</span>{r.input_error && <p className="text-xs text-red-700">{ui("Enter a valid non-negative count.")}</p>}</td><td data-label={ui("Variance / value")} className="p-3 text-right">{form.rows[i].counted_quantity === '' ? ui("Not counted") : <>{qty(r.difference)} {r.unit}<p className={r.value_difference < 0 ? 'text-xs text-red-700' : 'text-xs text-green-700'}>{money(r.value_difference)}</p></>}</td><td data-label={ui("Reason for variance")} className="p-3"><Input aria-label={ui("Variance reason {0} {1}", r.product_name, r.lot_number)} className="min-w-48" placeholder={ui("Explain shortage or surplus")} value={form.rows[i].reason} onChange={e => changeRow(i, 'reason', e.target.value)} /></td></tr>)}</tbody></table></div>
      <div className="grid gap-4 rounded-lg border bg-white p-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Label htmlFor="audit-evidence">{ui("Signed count sheet / evidence reference")}</Label><Input id="audit-evidence" placeholder={ui("Count sheet number, location and witness reference")} value={form.evidenceReference} onChange={e => setForm({ ...form, evidenceReference: e.target.value })} /></div>
        <div className="sm:col-span-2"><InventoryAdjustmentTreatment purpose={form.purpose} onPurpose={purpose=>setForm({...form,purpose,correctionAccountId:'',correctionConfirmed:false})} accountId={form.correctionAccountId} onAccount={correctionAccountId=>setForm({...form,correctionAccountId,correctionConfirmed:false})} confirmed={form.correctionConfirmed} onConfirmed={correctionConfirmed=>setForm({...form,correctionConfirmed})} accounts={correctionAccounts} disabled={busy||!draft} requiresOffset={draft&&(needsLoss||needsGain)} offsetAccount={offsetAccount} offsetAccountId={offsetReady?offsetAccountId:''} onOffsetAccount={id=>setForm({...form,lossAccountId:id,gainAccountId:id})}/>{!draft&&form.purpose==='opening_correction'&&form.correctionAccountId&&!correctionAccount&&<p className="mt-2 text-xs text-slate-600">{ui('Saved equity counterpart')}: {a.approved_plan?.find(line=>line.account_id===form.correctionAccountId)?.account_name||form.correctionAccountId}</p>}</div>
        {form.purpose==='operating'&&!draft&&savedOffsets.length>0&&<p className="text-xs text-slate-600">{ui(needsGain&&a.approved_treatment?.surplus_offset_policy!==STOCK_COUNT_SURPLUS_POLICY?'Saved adjustment accounts':STOCK_COUNT_OFFSET_LABEL)} · {savedOffsets.join(' / ')}</p>}

      </div>
    </fieldset>
    {['submitted','approved'].includes(a.status)&&!(a.status==='approved'?approvedOffsetReady:offsetReady)&&<p role="alert" className="text-xs text-red-700">{ui(offsetAccount?'Recount and obtain fresh approval with the mapped adjustment expense account.':STOCK_COUNT_OFFSET_SETUP)}</p>}
    {draft&&(needsLoss||needsGain)&&offsetAccount&&offsetAccountId&&!offsetReady&&<p role="alert" className="text-xs text-red-700">{ui(STOCK_COUNT_OFFSET_CHANGED)}</p>}
    <p className="text-xs text-slate-500">{ui("Counts use the stored stock unit and carrying cost; prices and QC status cannot be changed here. Zero must be entered explicitly. A matched count closes without posting. Variances need reasons and independent GM review. Approved changes post in today’s open accounting period.")}</p>
    <p className="text-xs"><Link className="inline-flex min-h-11 items-center font-medium text-primary underline" to="/accounting?tab=journals#setup-stock-corrections">{ui('Review previously posted setup entries')}</Link></p>
    <div className="flex flex-wrap gap-2 print:hidden">{draft && <><Button disabled={busy || !treatmentReady} onClick={() => perform('inventoryAuditSave', { auditId: a.id, revision: a.revision, ...form, lossAccountId:form.purpose==='operating'?form.lossAccountId:'',gainAccountId:form.purpose==='operating'?form.gainAccountId:'' })}>{busy ? ui("Saving...") : ui("Save counts")}</Button><Button variant="outline" disabled={busy || dirty || stale || !treatmentReady || !offsetReady} onClick={() => action('inventoryAuditSubmit')}>{a.managed_location ? ui("Record findings") : ui("Submit count")}</Button></>}{editable && workspace.can_post_adjustments && a.status === 'approved' && <Button disabled={busy || stale || dirty || !treatmentReady || !approvedOffsetReady} onClick={() => action('inventoryAuditPost')}>{ui("Post approved stock & journal adjustment")}</Button>}{a.journal_id && <Button variant="outline" asChild><Link to={`/accounting/journals/${a.journal_id}`}>{ui("View journal ")}{a.journal_number}</Link></Button>}</div>
    {(canReview || editable && ['draft', 'submitted', 'approved'].includes(a.status)) && <div className="rounded-lg border bg-white p-4 print:hidden"><Label htmlFor="audit-review-note">{ui("Review / recount / cancellation note")}</Label><Input id="audit-review-note" disabled={busy} placeholder={ui("Explain your decision (at least 5 characters)")} value={note} onChange={e => setNote(e.target.value)} /><div className="mt-3 flex flex-wrap gap-2">{canReview && <><Button disabled={busy || stale || !treatmentReady || !offsetReady || note.trim().length < 5} onClick={() => action('inventoryAuditApprove')}>{ui("Approve variance")}</Button><Button variant="outline" disabled={busy || note.trim().length < 5} onClick={() => action('inventoryAuditReturn')}>{ui("Return to accountant")}</Button></>}{editable && <><Button variant="outline" disabled={busy || dirty || note.trim().length < 5} onClick={() => action('inventoryAuditRecount')}>{ui("Start fresh recount (clears quantities)")}</Button><Button variant="outline" disabled={busy || dirty || note.trim().length < 5} onClick={() => action('inventoryAuditCancel')}>{ui("Cancel count")}</Button></>}</div></div>}
    {a.status === 'approved' && !workspace.can_post_adjustments && <p className="text-sm text-slate-800">{ui('Only top administrators with inventory adjustment access can post stock changes. Ask the General Manager to review this count.')}</p>}
    {a.status === 'approved' && <p className="text-sm text-green-800">{ui("Approved by ")}{a.approved_by_name}{ui(" on ")}{dateTime(a.approved_at)}{ui(". Stock remains unchanged until posted.")}</p>}
    {a.status === 'posted' && <p className="rounded-lg bg-green-50 p-3 text-sm text-green-900">{ui("Stock adjustment posted ")}{dateTime(a.posted_at)}{ui(". This count is read-only. Correct any later discrepancy with a new count.")}</p>}
    {a.status === 'referred' && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-900">{ui("Findings are recorded for follow-up with Distribution. No stock or accounting adjustment was posted. Share this count reference with the responsible manager.")}</p>}
    <div className="rounded-lg border bg-white p-4"><h3 className="mb-2 font-semibold">{ui("Audit trail")}</h3>{detail.history.map(h => <div key={h.id} className="border-t py-2 text-sm"><strong>{ui("Revision ")}{h.revision} · {AUDIT_STATUSES[h.status]}</strong><span className="ml-2 text-slate-600">{h.user_name} · {dateTime(h.created_date)}</span><p className="text-xs text-slate-500">{h.action.replace('inventoryAudit', '')}{h.reason ? ' · ' + h.reason : ''}</p></div>)}</div>
  </section>;
}

function MovementHistory({ row, close }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const [period,setPeriod]=useState({from:"",to:""}),[valid,setValid]=useState(true);
  const [page, setPage] = useState(1), [data, setData] = useState(null), [error, setError] = useState('');
  useEffect(() => { let active = true; setData(null); setError(''); call('inventoryAuditMovements', { balanceId: row.balance_id, page, ...period }).then(r => { if (active) setData(r); }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, [row.balance_id, page, period]);
  return <Dialog open onOpenChange={open => { if (!open) close(); }}><DialogContent className="max-w-4xl max-h-[85vh] overflow-auto"><DialogHeader><DialogTitle>{row.product_name} · {row.lot_number || ui("No lot")}{ui(" movement history")}</DialogTitle></DialogHeader><p className="text-xs text-slate-500">{ui("All movement statuses for this item and lot at ")}{row.warehouse_name}.</p><AccountingPeriodPicker {...period} allowOpen onChange={range=>{setPeriod(range);setPage(1);}} onValidityChange={setValid}/><ReportExport disabled={!data || !!error || !valid} getReport={async()=>{const movements=await loadReportPages(page=>call('inventoryAuditMovements',{balanceId:row.balance_id,page,...period}),'rows');return {title:'Inventory movement history',metadata:[['From',period.from||'—'],['Through',period.to||'—'],['Item',row.product_name],['Lot',row.lot_number],['Warehouse',row.warehouse_name]],sections:[{title:'Movements and adjustments',columns:['Date','Movement','Status','Quantity',{label:'Value',type:'money'},'Source warehouse','Destination warehouse','Reason','Document type','Document ID','Journal ID'],rows:movements.map(m=>[m.movement_date,m.movement_type,m.status,m.quantity,m.total_value,m.source_warehouse_id,m.destination_warehouse_id,m.reason,m.document_type,m.document_id,m.journal_id])}]};}}/>{error ? <p role="alert">{uiMessage(error)}</p> : !data ? <p role="status">{ui("Loading movements...")}</p> : <><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="p-2 text-left">{ui("Date / movement")}</th><th className="p-2 text-right">{ui("Quantity")}</th><th className="p-2 text-right">{ui("Value")}</th><th className="p-2 text-left">{ui("Reason / source")}</th></tr></thead><tbody>{data.rows.map(m => <tr key={m.id} className="border-t"><td className="p-2">{m.movement_date}<p className="text-xs">{m.movement_type.replaceAll('_', ' ')} · {m.status}</p></td><td className="p-2 text-right">{m.source_warehouse_id === m.destination_warehouse_id ? '' : m.destination_warehouse_id === row.warehouse_id ? '+' : '-'}{qty(m.quantity)} {row.unit}</td><td className="p-2 text-right">{money(m.total_value)}</td><td className="p-2">{m.reason}<p className="text-xs text-slate-500">{m.document_type} · {m.document_id}</p></td></tr>)}</tbody></table></div>{!data.rows.length && <p>{ui("No movements recorded for this lot.")}</p>}<div className="flex items-center justify-between"><span className="text-sm">{data.total}{ui(" movements · Page ")}{page}</span><div className="flex gap-2"><Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>{ui("Previous")}</Button><Button variant="outline" disabled={!data.has_more} onClick={() => setPage(page + 1)}>{ui("Next")}</Button></div></div></>}</DialogContent></Dialog>;
}
