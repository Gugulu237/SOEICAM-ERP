
/* localized-interface */
import { ui } from '@/lib/i18n';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {isInDateRange} from '@/lib/accounting-period';
import {businessDate} from '@/lib/business-date';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import { MobileDashboardIdentity, useDashboardIdentity } from './DashboardIdentity';
import DashboardTaskGrid from '@/components/shared/DashboardTaskGrid';
import PageHeader from '@/components/shared/PageHeader';
import DriverReceiveInventory from './DriverReceiveInventory';
import React, { useState } from 'react';
import { Truck, MapPin, Package, Phone, Play, Flag, AlertTriangle, ClipboardCheck, RefreshCw, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ProductThumb from '@/components/shared/ProductThumb';
import CustomerMapLinks from '@/components/customers/CustomerMapLinks';
import DriverActivityForm from './DriverActivityForm';
import { DRIVER_ACTIVITY_LABELS, latestDeliveryReports } from '@/lib/employee-dashboard';
import { driverRunStock } from '@/lib/driver-stock';
import { deliveryPointKey, latestDriverPlan } from '@/lib/driver-deliveries';
import CommercialReturns from '@/components/field/CommercialReturns';
import FieldInventoryCards from '@/components/field/FieldInventoryCards';
import MyStockOverview from '@/components/field/MyStockOverview';
import EmployeeStock from '@/views/EmployeeStock';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { usePhoneLayout } from '@/hooks/usePhoneLayout';
import { eligibleStockRecipient, STOCK_RECIPIENT_ROLES } from '@/lib/stock-recipient';
import DriverDeliveryPlanner, { DriverLoadReceipt } from './DriverDeliveryPlanner';

const formatQuantity = value => value == null ? '-' : new Intl.NumberFormat('en-CM', { maximumFractionDigits: 3 }).format(value);

const statusLabel = (status) => ({ approved: ui("Awaiting warehouse loading"), loaded: ui("Ready to depart"), in_transit: ui("On the road"), returned: ui("Returned to warehouse"), completed: 'Closed', cancelled: 'Cancelled' }[status] || status);

export default function DriverDashboard({ data, preview = false, loading = false, onRefresh, activeTab, onTabChange, onBackToMenu, managing=false, historyPeriod, onHistoryPeriodChange }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
  const { centralHero } = useDashboardIdentity();
  const auth = useCurrentUser();
  const phone = usePhoneLayout();
  const ownStock = !preview && !managing && data?.readOnly !== true && !auth.loading && !auth.error && !!auth.user?.id
    && STOCK_RECIPIENT_ROLES.includes(auth.principalRole) && eligibleStockRecipient(auth.employee)
    && (!data?.employee?.id || data.employee.id === auth.employee.id);

  const [selected, setSelected] = useState('');
  const tasks=[['receive','Receive inventory',ClipboardCheck],['plan','Plan deliveries & view customers',MapPin],['runs','My delivery runs',Truck],['inventory','Current stock',Package],['returns','Report expired collections',AlertTriangle]];
  const [localPanel,setLocalPanel]=useState('home');
  const panel=['home',...tasks.map(([key])=>key)].includes(activeTab)?activeTab:localPanel;
  const setPanel=value=>{setSelected('');setSearch('');onTabChange?onTabChange(value):setLocalPanel(value);};
  const backToMenu=()=>{setSelected('');onBackToMenu?onBackToMenu():setPanel('home');};
  preview=preview||managing||data?.readOnly===true;
  const [tab, setTab] = useState('active');
  const [task, setTask] = useState(null);
  const [search, setSearch] = useState('');
  const ready = !!data?.employee && (!data.employee.status || data.employee.status==='active') && !loading;
  const runs = data?.dispatches || [], activities = data?.activities || [], stops = data?.stops || [];
  const returned = (id) => activities.some((a) => a.dispatch_id === id && a.type === 'trip_returned');
  const activeRuns = runs.filter((r) => ['approved', 'loaded', 'in_transit'].includes(r.status) && !returned(r.id));
  const today = data?.date || businessDate();
  const history = runs.filter(r => !activeRuns.includes(r) && (!historyPeriod || isInDateRange(r.dispatch_date,historyPeriod)));
  function chooseRuns(nextTab) {
    setTab(nextTab);
    onHistoryPeriodChange?.(nextTab === 'period' ? {from:today.slice(0,8)+'01',to:today} : null);
  }
  const current = runs.find((r) => r.id === selected);
  const expandStock=!phone || current?.status!=='in_transit' || returned(current.id);
  const stock = driverRunStock(data || {}, current);
  const expiredCollections=(data?.expiredCollections||[]).filter(record=>record.dispatch_id===selected);
  const currentActivities = activities.filter((a) => a.dispatch_id === selected);
  const reports = latestDeliveryReports(activities);
  const activeIds = new Set(activeRuns.map((r) => r.id));
  const activeStops = stops.filter((s) => activeIds.has(s.dispatch_id));
  const pending = activeStops.filter((s) => reports.get(s.id)?.type !== 'delivery_completed');
  const planOrder = new Map((latestDriverPlan(activities, selected)?.planned_stops || []).map((point, index) => [deliveryPointKey(point), index]));
  const currentStops = stops.filter((s) => s.dispatch_id === selected && [s.customer_name, s.location_name, s.location?.address, s.location?.town].join(' ').toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (planOrder.get(deliveryPointKey(a)) ?? Infinity) - (planOrder.get(deliveryPointKey(b)) ?? Infinity));
  const doneToday = new Set(activities.filter((a) => a.type === 'delivery_completed' && new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Douala', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(a.recorded_at)) === data?.date).map((a) => a.order_id)).size;
  const canReport = current && current.status === 'in_transit' && !returned(current.id) && ready && !preview;
  const openTask = (type, order) => { if (!preview && ready) setTask({ dispatch: current, type, order }); };

  if(panel==='home')return <div className="min-w-0 space-y-4">{!centralHero&&<header><MobileDashboardIdentity/><h1 className="hidden text-xl font-semibold sm:block">{ui('Driver workspace')}</h1></header>}{ownStock && <MyStockOverview />}<DashboardTaskGrid label={ui('Driver inventory actions')} tasks={tasks.map(([key,label,icon])=>({key,label:ui(label),icon,primary:key==='receive',onSelect:()=>setPanel(key)}))}/></div>;
  const heading=<PageHeader title={current&&panel==='runs'?current.dispatch_number:ui(tasks.find(([key])=>key===panel)?.[1])} back={{onClick:current&&panel==='runs'?()=>setSelected(''):backToMenu,label:ui(current&&panel==='runs'?'All my runs':'Driver workspace')}}/>;
  if(panel!=='runs')return <div className="min-w-0 space-y-4">{heading}{panel==='receive'?<DriverReceiveInventory data={data||{}} preview={preview||!ready} onRefresh={onRefresh}/>:panel==='plan'?<DriverDeliveryPlanner data={data||{}} preview={preview||!ready} onRefresh={onRefresh}/>:panel==='inventory'?ownStock?<EmployeeStock embedded/>:<FieldInventoryCards employeeId={data?.employee?.id} enabled={ready&&(!preview||managing)}/>:<CommercialReturns key={data?.employee?.id} employeeId={data?.employee?.id} driver preview={preview||!ready} onChanged={onRefresh}/>}</div>;

  return <div className="min-w-0 space-y-5">
    {heading}
    {!current&&<div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[[ui("Active runs"), activeRuns.length], [ui("Stops to follow up"), pending.length], [ui("Complete deliveries reported today"), doneToday], [ui("Runs back for reconciliation"), runs.filter((r) => returned(r.id) && !['completed', 'cancelled'].includes(r.status)).length]].map(([label, value]) => <div key={label} className="rounded-2xl border bg-white p-4 sm:p-5"><p className="text-xs text-slate-500">{label}</p><p className="mt-2 text-2xl font-bold text-slate-900">{ready ? value : '—'}</p></div>)}</div>}
    {!current ? <section><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">{ui("My runs")}</h2><div className="flex flex-wrap gap-1"><Button variant={tab === 'active' ? 'default' : 'outline'} onClick={() => chooseRuns('active')}>{ui("Active")}</Button><Button variant={tab === 'history' ? 'default' : 'outline'} onClick={() => chooseRuns('history')}>{ui("Recent history")}</Button>{onHistoryPeriodChange && <Button variant={tab === 'period' ? 'default' : 'outline'} onClick={() => chooseRuns('period')}>{ui('Reporting period')}</Button>}</div></div>
      {tab === 'period' && historyPeriod && <AccountingPeriodPicker {...historyPeriod} className="mb-4" maxDate={today} onChange={onHistoryPeriodChange}/>}
      <div className="grid gap-4 lg:grid-cols-2">{!(tab === 'active' ? activeRuns : history).length && <div className="rounded-2xl border border-dashed bg-white p-8 text-center lg:col-span-2"><Truck size={34} className="mx-auto mb-3 text-slate-400" /><h3 className="font-semibold">{ready ? ui("No runs in this view") : ui("Your assigned runs will appear here")}</h3><p className="mt-2 text-sm text-slate-500">{ui("Dispatch assigns your vehicle, route and customer orders before departure.")}</p></div>}
        {[...(tab === 'active' ? activeRuns : history)].sort((a, b) => (tab === 'active' ? 1 : -1) * (a.dispatch_date || '').localeCompare(b.dispatch_date || '')).map((r) => <button key={r.id} onClick={() => { setSelected(r.id); setSearch(''); }} className="rounded-2xl border bg-white p-5 text-left transition hover:border-blue-400 hover:shadow-sm"><div className="flex flex-wrap items-start justify-between gap-2"><span className="rounded-xl bg-blue-50 p-3 text-blue-700"><Truck size={23} /></span><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium">{returned(r.id) && !['completed', 'cancelled'].includes(r.status) ? ui("Back at base · reconciliation pending") : statusLabel(r.status)}</span></div><h3 className="mt-4 text-lg font-semibold">{r.route_name || ui("Assigned delivery run")}</h3><p className="mt-1 text-sm text-slate-500">{r.vehicle_name} · {r.dispatch_number}</p><div className="mt-5 flex justify-between border-t pt-3 text-xs text-slate-500"><span>{r.dispatch_date}</span><span>{stops.filter((s) => s.dispatch_id === r.id).length}{ui(" customer orders →")}</span></div></button>)}
      </div>{tab === 'history' && <p className="mt-3 text-xs text-slate-500">{ui("History includes recently closed runs from the last 30 days and runs still awaiting reconciliation.")}</p>}
    </section> : <section className="space-y-5">
      <div className="rounded-2xl border bg-white p-5"><div className="flex flex-wrap justify-between gap-4"><div><h2 className="text-xl font-bold">{current.route_name || current.dispatch_number}</h2><p className="mt-1 text-sm text-slate-500">{current.vehicle_name} · {current.dispatch_number} · {current.dispatch_date}</p></div><span className="h-fit rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800">{returned(current.id) ? ui("Return reported to dispatch") : statusLabel(current.status)}</span></div>
        <div className="mt-4 flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-sm"><Users size={18} className="mt-0.5 shrink-0 text-blue-600" /><div><p className="font-medium">{ui("Commercial agent: ")}{current.salesperson_name || ui("Not paired yet")}</p><p className="mt-1 text-xs leading-5 text-slate-500">{ui("Your agent records the customer, cash or credit terms, exact supplied quantities and receipt photo. Delivery outcome reports below are for coordination.")}</p></div></div>
        {current.notes && <p className="mt-4 rounded-xl bg-slate-50 p-3 text-sm">{current.notes}</p>}
        <div className="mt-4 flex flex-wrap gap-2">{!preview && current.status === 'loaded' && !returned(current.id) && <Button className="h-11" disabled={preview || !ready} onClick={() => openTask('trip_started', null)}><Play size={16} className="mr-2" />{ui("Start run")}</Button>}
          {!preview && ['approved', 'loaded', 'in_transit'].includes(current.status) && !returned(current.id) && <Button variant="outline" className="h-11" disabled={preview || !ready} onClick={() => openTask('incident', null)}><AlertTriangle size={16} className="mr-2" />{ui("Report an issue")}</Button>}
          {!preview && current.status === 'in_transit' && !returned(current.id) && <Button variant="outline" className="h-11" disabled={!canReport} onClick={() => openTask('trip_returned', null)}><Flag size={16} className="mr-2" />{ui("Back at base")}</Button>}</div>
      </div>
      <section className="rounded-xl border bg-card p-3 sm:p-5">
        <details key={current.id} open={expandStock}>
          <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold">{ui("Finished products out for delivery")} <span className="ml-1 text-xs font-normal text-muted-foreground">({stock.rows.length})</span></summary>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2"><p className="mt-1 text-xs leading-5 text-slate-500">{ui("Loaded and supplied figures belong to this run. On vehicle is the recorded physical stock at the vehicle location.")}</p><Button variant="outline" size="sm" disabled={loading} onClick={onRefresh}><RefreshCw size={15} className={`mr-2 ${loading ? 'animate-spin' : ''}`} />{ui("Refresh stock")}</Button></div>
        {!stock.rows.length ? <p className="mt-4 text-sm text-slate-500">{ui("No finished products are recorded on this load yet.")}</p> : <div className="mt-4 overflow-x-auto"><table className="mobile-table-cards w-full min-w-[620px] text-sm"><thead><tr className="border-b text-left text-xs text-slate-500"><th className="pb-3 pr-4 font-medium">{ui("Product")}</th><th className="pb-3 px-3 text-right font-medium">{current.status === 'approved' ? ui("Planned") : ui("Loaded")}</th><th className="pb-3 px-3 text-right font-medium">{ui("Supplied")}</th><th className="pb-3 px-3 text-right font-medium">{ui("Replaced free")}</th><th className="pb-3 px-3 text-right font-medium">{ui('Dégustation')}</th><th className="pb-3 px-3 text-right font-medium">{ui("Returned")}</th><th className="pb-3 px-3 text-right font-medium">{ui("Load on vehicle")}</th><th className="pb-3 pl-3 text-right font-medium">{ui("Usable")}</th></tr></thead><tbody>{stock.rows.map(row => <tr key={row.product.id} className="border-b border-slate-100 last:border-b-0"><td data-label={ui("Product")} className="py-3 pr-4"><div className="flex items-center gap-3"><ProductThumb product={row.product} size={48} /><div><p className="font-medium">{row.product.name}</p><p className="mt-1 text-xs text-slate-500">{row.unit}</p></div></div></td><td data-label={current.status === 'approved' ? ui('Planned') : ui('Loaded')} className="px-3 py-3 text-right tabular-nums">{formatQuantity(current.status === 'approved' ? row.planned : row.loaded)}</td><td data-label={ui("Supplied")} className="px-3 py-3 text-right tabular-nums">{formatQuantity(row.supplied)}</td><td data-label={ui("Replaced free")} className="px-3 py-3 text-right tabular-nums">{formatQuantity(row.replaced)}</td><td data-label={ui('Dégustation')} className="px-3 py-3 text-right tabular-nums"><p>{ui('Given away')}: {formatQuantity(row.degustationGiven)}</p><p>{ui('Remaining')}: {formatQuantity(row.degustationReserved)}</p></td><td data-label={ui("Returned")} className="px-3 py-3 text-right tabular-nums">{formatQuantity(row.returned)}</td><td data-label={ui("Load on vehicle")} className="px-3 py-3 text-right font-semibold tabular-nums text-blue-800">{current.status === 'approved' ? '-' : formatQuantity(row.onVehicle)}</td><td data-label={ui("Usable")} className="pl-3 py-3 text-right tabular-nums">{current.status === 'approved' ? '-' : formatQuantity(row.usable)}</td></tr>)}</tbody></table></div>}
        <p className="mt-3 text-xs leading-5 text-slate-500">{ui("Supplied quantities come from confirmed vehicle stock movements. Draft supplies and driver outcome reports do not reduce these balances. Usable excludes expired or unreleased lots.")}</p>
        </details>
        {stock.shared && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-800">{ui("This vehicle location is shared by another open run. Its live balance includes all stock currently held there.")}</p>}
        {!stock.live && current.status !== 'approved' && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-800">{['returned', 'completed', 'cancelled'].includes(current.status) ? ui("Historical run: current vehicle stock is hidden because the vehicle may now be assigned to another delivery team.") : ui("Live vehicle stock is unavailable. Refresh or ask dispatch to confirm the vehicle stock location.")}</p>}
        <DriverLoadReceipt key={JSON.stringify([current.id, stock.rows.map(row => row.loaded)])} data={data} run={current} preview={preview || !ready} onRefresh={onRefresh} />
      </section>
      <details key={current.id} open={expandStock} className="rounded-xl border bg-card p-3 sm:p-5"><summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold">{ui("Expired goods collected from customers")} <span className="ml-1 text-xs font-normal text-muted-foreground">({expiredCollections.length})</span></summary><p className="mt-2 text-xs leading-5 text-slate-900">{ui("Keep these separately from fresh products. The warehouse receives them into quarantine when the vehicle returns.")}</p>{expiredCollections.map(record => <p key={record.id} className="mt-3 border-t border-slate-200 pt-3 text-sm">{record.customer_name}: {record.quantity} {record.unit} / {record.product_name} / {record.status === 'replaced' ? ui("Fresh replacement given") : ui("Replacement pending")} / {record.return_received_at ? ui("Received at warehouse") : ui("Quarantined on vehicle")}</p>)}</details>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 font-semibold"><MapPin size={18} />{ui("Customer stops")}</h3><input aria-label={ui("Find a delivery stop")} placeholder={ui("Find customer or address…")} className="h-10 rounded-lg border bg-white px-3 text-sm" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          {!currentStops.length && <p className="rounded-xl border bg-white p-5 text-sm text-slate-500">{ui("No customer orders match this run and search. Ask dispatch to link the delivery orders to this run.")}</p>}
          {currentStops.map((s) => { const report = reports.get(s.id); return <article key={s.id} className="space-y-3 rounded-2xl border bg-white p-5"><div className="flex flex-wrap justify-between gap-2"><div><h4 className="font-semibold">{s.customer_name}</h4><p className="text-xs text-slate-500">{s.location_name || ui("Main delivery address")} · {s.order_number}</p></div>{report && <span className="h-fit rounded-full bg-slate-50 px-2 py-1 text-xs text-slate-800">{DRIVER_ACTIVITY_LABELS[report.type]}</span>}</div>
            <p className="text-sm text-slate-600">{[s.location?.address, s.location?.neighbourhood, s.location?.town].filter(Boolean).join(', ') || ui("Address not recorded")}</p>{s.location?.delivery_instructions && <p className="rounded-lg bg-slate-50 p-3 text-sm">{s.location.delivery_instructions}</p>}
            <div className="flex flex-wrap items-center justify-between gap-2"><CustomerMapLinks customer={s.location} />{s.location?.phone && <a href={'tel:' + s.location.phone.replace(/[^+\d]/g, '')} className="inline-flex min-h-10 items-center gap-2 text-sm text-blue-700"><Phone size={15} />{s.location.contact_person || s.location.phone}</a>}</div>
            <div className="divide-y border-y">{(data.orderLines || []).filter((l) => l.order_id === s.id).map((l) => <div key={l.id} className="flex items-center gap-3 py-2"><ProductThumb product={data.products?.find((p) => p.id === l.product_id)} name={l.product_name} size={44} /><span className="flex-1 text-sm">{l.product_name}</span><span className="text-sm font-semibold">{l.quantity} {l.unit || ui("units")}</span></div>)}</div>
            {report && <p className="text-xs text-slate-500">{ui("Reported ")}{new Date(report.recorded_at).toLocaleString()} · {['completed', 'cancelled'].includes(current.status) ? ui("Driver report") : ui("Awaiting dispatch reconciliation")}{report.notes ? ' · ' + report.notes : ''}</p>}
            {!preview && <Button className="h-11" disabled={!canReport || report?.type === 'delivery_completed'} onClick={() => openTask('delivery_completed', s)}><ClipboardCheck size={16} className="mr-2" />{report?.type === 'delivery_completed' ? ui("Delivery report saved") : report ? ui("Record another delivery attempt") : ui("Record delivery outcome")}</Button>}
          </article>; })}
        </div>
        <aside className="space-y-4"><div className="rounded-2xl border border-blue-100 bg-blue-50 p-5"><h3 className="font-semibold text-blue-900">{ui("When the run ends")}</h3><p className="mt-2 text-sm leading-6 text-blue-800">{ui("Report your return to base. Warehouse staff count and receive the remaining finished products before closing the run.")}</p><p className="mt-2 text-xs leading-5 text-blue-800">{ui("Your commercial agent hands collected cash to the cashier through the cash handover workflow.")}</p></div>
          <div className="rounded-2xl border bg-white p-5"><h3 className="font-semibold">{ui("Run activity")}</h3>{!currentActivities.length && <p className="mt-3 text-sm text-slate-500">{ui("No activity reported yet.")}</p>}{[...currentActivities].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at)).map((a) => <div key={a.id} className="mt-3 border-t pt-3 text-sm"><p className="font-medium">{DRIVER_ACTIVITY_LABELS[a.type]}</p><p className="text-xs text-slate-500">{a.customer_name} · {new Date(a.recorded_at).toLocaleString()}</p>{a.notes && <p className="mt-1 text-xs text-slate-600">{a.notes}</p>}</div>)}</div>
        </aside>
      </div>
    </section>}
    {task && !preview && <DriverActivityForm key={task.dispatch.id + (task.order?.id || task.type)} task={task} onClose={() => setTask(null)} onDone={() => { setTask(null); onRefresh(); }} />}
  </div>;
}
