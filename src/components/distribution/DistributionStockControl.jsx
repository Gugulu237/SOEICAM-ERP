import HelpNotice from '@/components/shared/HelpNotice';

/* localized-messages */
import { uiMessage } from '@/lib/i18n';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React,{useCallback,useEffect,useRef,useState} from 'react';
import {useSearchParams,useNavigate} from '@/lib/router';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {invokeFieldOps} from '@/lib/field-ops';
import {businessDate} from '@/lib/business-date';
import {formatXAF,formatDate} from '@/lib/formatters';
import {canViewAllCommercialReports} from '@/lib/operations-access';
import {Button} from '@/components/ui/button';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogFooter} from '@/components/ui/dialog';
import {useToast} from '@/components/ui/use-toast';
import ProductThumb from '@/components/shared/ProductThumb';
import StatusBadge from '@/components/shared/StatusBadge';
import KPICard from '@/components/shared/KPICard';
import DispatchReconciliation from './DispatchReconciliation';
import {RefreshCw,Undo2} from 'lucide-react';
import {useStockSave} from './IssueGoods';
export {default as IssueGoods} from './IssueGoods';

const invoke=async body=>(await invokeFieldOps(body)).data;
const selectClass='h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm';
const open=['loaded','in_transit'];
export default function DistributionStockControl(){
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const {role,user}=useCurrentUser(),[params,setParams]=useSearchParams(),navigate=useNavigate(),{toast}=useToast();
  const day=params.get('date') || businessDate();
  const from=params.get('from') || day,to=params.get('to') || day;
  const agent=params.get('commercial') || '',selectedId=params.get('run') || '';
  const [data,setData]=useState(null),[loading,setLoading]=useState(true),[refreshing,setRefreshing]=useState(false),[error,setError]=useState(''),[modal,setModal]=useState(''),[busy,setBusy]=useState('');
  const sequence=useRef(0);
  const load=useCallback(async(quiet=false)=>{const id=++sequence.current;if(!quiet)setLoading(true);setRefreshing(true);setError('');try{const result=await invoke({action:'distributionControl',from,to});if(id===sequence.current)setData(result);}catch(e){if(id===sequence.current)setError(e.message);}finally{if(id===sequence.current){setLoading(false);setRefreshing(false);}}},[from,to]);
  useEffect(()=>{load();const timer=setInterval(()=>{if(!document.hidden)load(true);},30000);return()=>{sequence.current++;clearInterval(timer);};},[load]);
  const change=(key,value)=>setParams(old=>{if(value)old.set(key,value);else old.delete(key);if(key==='commercial'||key==='date')old.delete('run');return old;});
  function changePeriod(next){
    setParams(old=>{
      old.set('from',next.from);old.set('to',next.to);old.delete('date');old.delete('run');
      return old;
    });
  }
  async function closeRun(run){setBusy(run.id);try{await invoke({action:'closeDistributionRun',dispatchId:run.id});toast({title:ui("Run reconciled and closed")});await load(true);}catch(e){toast({title:ui("Could not close run"),description:e.message,variant:'destructive'});}finally{setBusy('');}}
  if(loading&&!data)return <p role="status" className="p-10 text-center text-slate-500">{ui("Loading Distribution stock control...")}</p>;
  const holders=(data?.agents || []).filter(a=>a.has_current_stock),activeAgent=holders.some(a=>a.id===agent)?agent:'';
  const runs=(data?.runs || []).filter(r=>r.has_current_stock&&(!activeAgent||r.salesperson_id===activeAgent)),agents=holders.filter(a=>!activeAgent||a.id===activeAgent);
  // A saved run link can still open its history after the last goods are returned.
  const selected=(data?.runs || []).find(r=>r.id===selectedId);
  const total=key=>agents.reduce((sum,a)=>sum+Number(a[key] || 0),0);
  return <section className="space-y-5"><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold">{ui("Field stock")}</h2><HelpNotice title={ui("Field stock")}><p>{ui("Follow goods from the factory through the driver and agent to customer supplies and counted returns.")}</p></HelpNotice></div><div className="flex gap-2"><Button variant="outline" disabled={refreshing} onClick={()=>load(true)}><RefreshCw size={15} className="mr-1"/>{ui("Refresh")}</Button></div></div>
    <div className="grid gap-3 rounded-xl border bg-white p-4 sm:grid-cols-2"><AccountingPeriodPicker from={from} to={to} onChange={changePeriod}/><label className="space-y-1 text-sm">{ui("Stock holder")}<select className={selectClass} value={activeAgent} onChange={e=>change('commercial',e.target.value)}><option value="">{ui("All current stock holders")}</option>{holders.map(a=><option key={a.id} value={a.id}>{a.full_name}{a.status!=='active'?ui(" (inactive)"):''}</option>)}</select></label></div>
    {error&&<p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{uiMessage(error)}</p>}{loading&&<p role="status" className="text-sm text-slate-500">{ui("Loading...")}</p>}
    {data&&!loading&&<><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><KPICard title={ui("Open stock issues")} value={runs.filter(r=>open.includes(r.status)).length} subtitle={<HelpNotice title={ui("Distribution help")}><p>{ui("Current company stock on the road")}</p></HelpNotice>}/><KPICard title={ui("Posted field supplies")} value={formatXAF(total('sales'))} subtitle={from===to?formatDate(to):formatDate(from)+' - '+formatDate(to)}/><KPICard title={ui("Cash collected in field")} value={formatXAF(total('cash_collected'))} subtitle={<HelpNotice title={ui("Distribution help")}><p>{ui("Customer cash, before Cashier handover")}</p></HelpNotice>}/><KPICard title={ui("Runs needing review")} value={runs.filter(r=>r.error||r.reconciliation?.hasVariance).length} subtitle={<HelpNotice title={ui("Distribution help")}><p>{ui("Assignment errors or stock differences")}</p></HelpNotice>}/></div>
    {data.unverified_supplies>0&&<p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-900">{data.unverified_supplies}{ui(" supply record(s) could not be confirmed against a run, stock issues and posted accounting. They are excluded from the performance totals.")}</p>}
    <div className="flex items-center justify-between"><h3 className="font-semibold">{ui("Current stock holders")}</h3>{canViewAllCommercialReports(role)&&<Button size="sm" variant="outline" onClick={()=>navigate('/commercial?section=performance'+(activeAgent?(role==='admin'?'&employee=':'&commercial=')+encodeURIComponent(activeAgent):''))}>{ui("Full Commercial reports")}</Button>}</div>
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{agents.map(a=><button key={a.id} onClick={()=>change('commercial',a.id===activeAgent?'':a.id)} className={'rounded-xl border bg-white p-4 text-left '+(a.id===activeAgent?'border-slate-400 ring-1 ring-primary':'hover:border-slate-300')}><div className="flex items-start justify-between"><strong className="text-sm">{a.full_name}</strong><span className="text-xs text-slate-500">{a.open_runs}{ui(" open run(s)")}</span></div><p className="mt-3 text-xl font-bold">{formatXAF(a.sales)}</p><div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-500"><span>{a.supplies}{ui(" supplies · ")}{a.customers_supplied}{ui(" customers")}</span><span>{ui("Credit ")}{formatXAF(a.credit)}</span><span>{a.new_customers}{ui(" new customers")}</span><span>{a.verified_customers}{ui(" verified acquisitions")}</span></div></button>)}</div><HelpNotice title={ui("Distribution help")}><p>{ui("Only employees currently holding goods are shown, including held or expired stock. Pending returns remain here until warehouse receipt is confirmed. The reporting period applies to their sales figures.")}</p></HelpNotice>
    <h3 className="font-semibold">{ui("Goods out, supplies and goods returned")}</h3><div className="grid gap-3 md:grid-cols-2">{runs.map(r=><button key={r.id} className={'rounded-xl border bg-white p-4 text-left '+(r.id===selectedId?'border-blue-400 ring-1 ring-blue-100':'hover:border-blue-300')} onClick={()=>change('run',r.id)}><div className="flex items-center justify-between gap-3"><strong className="text-sm">{r.dispatch_number || ui("Delivery run")}</strong><StatusBadge status={r.status}/></div><p className="mt-2 text-sm">{r.salesperson_name || data.staff.find(e=>e.id===r.salesperson_id)?.full_name || ui("Agent not assigned")} + {r.driver_name || data.staff.find(e=>e.id===r.driver_id)?.full_name || ui("Driver not assigned")}</p><p className="mt-1 text-xs text-slate-500">{r.vehicle_name || ui("Vehicle not assigned")}{ui(" · From ")}{r.warehouse_name || data.warehouses.find(w=>w.id===r.warehouse_id)?.name || ui("Source not recorded")} · {formatDate(r.dispatch_date)}</p>{r.error?<p className="mt-3 text-xs text-red-700">{uiMessage(r.error)}</p>:<div className="mt-3 flex flex-wrap gap-3 text-xs"><span>{ui("Loaded cost ")}{formatXAF(r.total_loaded_value)}</span><span>{ui("Run sales ")}{formatXAF(r.reconciliation.totalSales)}</span><span className={r.reconciliation.hasVariance?'font-semibold text-slate-700':'text-emerald-700'}>{r.reconciliation.hasVariance?ui("Stock difference to review"):ui("Stock balances")}</span></div>}</button>)}</div>{!runs.length&&<p className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500">{ui("No current stock issues for this selection. Warehouse management issues delivery goods from Inventory.")}</p>}
    {selected&&<section className="space-y-4 rounded-2xl border border-blue-200 bg-blue-50/30 p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{selected.dispatch_number}{ui(" · Stock reconciliation")}</h3><div className="flex gap-2"><Button size="sm" variant="outline" onClick={()=>navigate('/distribution/dispatches/'+selected.id)}>{ui("Run details")}</Button><Button size="sm" variant="ghost" onClick={()=>change('run','')}>{ui("Close preview")}</Button></div></div>{selected.error?<p role="alert" className="text-sm text-red-700">{uiMessage(selected.error)}</p>:<DispatchReconciliation key={selected.id} dispatch={selected} snapshot={selected.reconciliation} products={data.products} canManage userName={user?.full_name || user?.email} onChanged={()=>load(true)}/>}{selected.customer_returns?.length>0&&<div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4"><h4 className="text-sm font-semibold">{ui("Expired customer collections · separate quarantine")}</h4>{selected.customer_returns.map(r=><div key={r.id} className="flex items-center gap-3 border-b border-slate-100 py-2 text-sm"><ProductThumb product={data.products.find(p=>p.id===r.product_id)} name={r.product_name}/><div className="min-w-0 flex-1"><strong>{r.product_name}</strong><p className="text-xs text-slate-600">{r.customer_name}{ui(" · Printed batch ")}{r.returned_lot_number || ui("not recorded")}</p></div><div className="text-right"><strong>{r.quantity} {r.unit}</strong><p className="text-xs text-slate-600">{r.return_received_at?ui("Received into warehouse quarantine"):ui("Awaiting warehouse receipt")}</p></div></div>)}<p className="text-xs text-slate-900">{ui("These collections do not increase fresh saleable stock or the original load quantity.")}</p></div>}{selected.status==='returned'&&<Button disabled={!!busy||!!selected.error||selected.reconciliation?.hasVariance} onClick={()=>closeRun(selected)}>{busy===selected.id?ui("Closing..."):ui("Close reconciled run")}</Button>}</section>}
    {!!data.legacy.length&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4"><div><h3 className="text-sm font-semibold text-slate-900">{ui("Older individual custody stock")}</h3><p className="mt-1 text-xs text-slate-800">{data.legacy.length}{ui(" old custody location(s) still hold goods. Recover these explicitly; new supplies use vehicle stock.")}</p></div><Button size="sm" variant="outline" onClick={()=>setModal('legacy')}><Undo2 size={14} className="mr-1"/>{ui("Receive old custody stock")}</Button></div>}
    </>}

    {modal==='legacy'&&data&&<LegacyRecovery data={data} onClose={()=>setModal('')} onSaved={()=>{setModal('');load(true);}}/>}
  </section>;
}


function LegacyRecovery({data,onClose,onSaved}){
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const [source,setSource]=useState(data.legacy[0]?.id || ''),[destination,setDestination]=useState(''),{busy,error,save}=useStockSave(onSaved);
  const location=data.legacy.find(w=>w.id===source),quantities=new Map();for(const lot of location?.lots || [])quantities.set(lot.product_id,(quantities.get(lot.product_id)||0)+Number(lot.quantity));
  return <Dialog open onOpenChange={()=>!busy&&onClose()}><DialogContent className="max-w-xl"><DialogHeader><DialogTitle>{ui("Recover older individual custody stock")}</DialogTitle></DialogHeader><HelpNotice title={ui("Distribution help")}><p>{ui("Receive all recorded finished goods from the selected old custody location. Printed lot, expiry and QC status are preserved. Count these goods before confirmation.")}</p></HelpNotice><select aria-label={ui("Old custody location")} className={selectClass} value={source} disabled={busy} onChange={e=>setSource(e.target.value)}>{data.legacy.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select><div className="max-h-60 overflow-y-auto space-y-2">{[...quantities].map(([id,qty])=><div key={id} className="flex items-center justify-between text-sm"><span>{data.products.find(p=>p.id===id)?.name || ui("Unrecognised stock: review before recovery")}</span><strong>{qty} {data.products.find(p=>p.id===id)?.unit}</strong></div>)}</div><select aria-label={ui("Receiving warehouse")} className={selectClass} value={destination} disabled={busy} onChange={e=>setDestination(e.target.value)}><option value="">{ui("Choose receiving warehouse")}</option>{data.warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select>{error&&<p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}<DialogFooter><Button variant="outline" disabled={busy} onClick={onClose}>{ui("Cancel")}</Button><Button disabled={busy||!source||!destination||!quantities.size} onClick={()=>save({action:'recoverLegacyCustody',warehouseId:source,toWarehouseId:destination,lines:[...quantities].map(([product_id,quantity])=>({product_id,quantity})),reason:'Physically received older custody stock at warehouse'})}>{busy?ui("Receiving..."):ui("Confirm physically received goods")}</Button></DialogFooter></DialogContent></Dialog>;
}
