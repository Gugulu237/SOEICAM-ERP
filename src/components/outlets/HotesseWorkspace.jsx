
/* localized-messages */
import { sourceMessage, uiMessage } from '@/lib/i18n';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import { MobileDashboardIdentity, useDashboardIdentity } from '@/components/home/DashboardIdentity';
import React, { useState } from 'react';
import { ClipboardCheck, Package, Store, Truck, History, BarChart3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import DashboardTaskGrid from '@/components/shared/DashboardTaskGrid';
import PageHeader from '@/components/shared/PageHeader';
import ProductThumb from '@/components/shared/ProductThumb';
import CustomerMapLinks from '@/components/customers/CustomerMapLinks';
import OutletRetailSaleForm from './OutletRetailSaleForm';
import OutletDailyReportForm from './OutletDailyReportForm';
import OutletShelfCheckForm from './OutletShelfCheckForm';
import OutletDeliveryHistory from './OutletDeliveryHistory';
import OutletReportHistory from './OutletReportHistory';
import { hotessePerformance } from '@/lib/staff-performance';
import { formatQuantity, formatDateTime } from '@/lib/formatters';

export default function HotesseWorkspace({ data, loading, preview, onRefresh, activeTab, onTabChange, onBackToMenu, managing=false, renderHome }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
  const { centralHero } = useDashboardIdentity();

  const [selected, setSelected] = useState(''), [localTab, setLocalTab] = useState('home'), [reporting, setReporting] = useState(null), [message, setMessage] = useState('');
  const tasks=[['today','Daily report',ClipboardCheck],['stock','Shelf stock',Package],['deliveries','Supplies & batches',Truck],['history','Report history',History],['performance','Performance & rewards',BarChart3]];
  const tab=['home',...tasks.map(([key])=>key)].includes(activeTab)?activeTab:localTab;
  const setTab=value=>onTabChange?onTabChange(value):setLocalTab(value);
  const backToMenu=()=>onBackToMenu?onBackToMenu():setTab('home');
  preview=preview||managing||data?.readOnly===true;
  const source = data || {}, locations = source.locations || [], reports = source.reports || [];
  const location = locations.find(row => row.id === selected) || locations[0];
  const products = source.outletProducts?.[location?.id] || [], deliveries = source.outletDeliveries?.[location?.id] || [];
  const performance = hotessePerformance(reports, source.date || '');
  const openDaily = id => !preview && !loading && !!location && !location.daily_report_submitted && products.length>0 && setReporting({ type: 'daily', location: { ...location }, products: [...products], snapshotKey: location.stock_snapshot_key, focusProductId: id });
  const openRetail = product => !preview && !loading && !!location && !location.daily_report_submitted && product.display_quantity>0 && setReporting({type:'retail',location:{...location},product:{...product},snapshotKey:location.stock_snapshot_key});
  const openDelivery = delivery => !preview && !loading && !!location && setReporting({ type: 'delivery', location: { ...location }, products: [...products], snapshotKey: location.stock_snapshot_key, delivery });
  const ProductPhotoTag = preview || tab==='stock' ? 'div' : 'button';
  const canReportFromPhoto=ProductPhotoTag==='button';
  const done = () => { setReporting(null); setMessage(sourceMessage("Report sent to management. Accounting and warehouse stock are unchanged.")); onRefresh?.(); };
  return <div className="space-y-5">
    {tab==='home'&&renderHome?renderHome({source,locations,reports,loading,preview,setSelected,setTab,openDaily}):<>
    {tab==='home'?<header className={(centralHero ? "hidden sm:block " : "") + "rounded-2xl border bg-secondary/50 p-4 sm:border-0 sm:bg-transparent sm:p-0"}><MobileDashboardIdentity /><div className="hidden flex-wrap items-center sm:flex justify-between gap-2"><h1 className="text-xl font-semibold">{ui("My point of sale")}</h1><span className="text-xs text-slate-500">{source.date || ui("Loading date...")}</span></div></header>:<PageHeader title={ui(tasks.find(([key])=>key===tab)?.[1])} back={{onClick:backToMenu,label:ui('My point of sale')}}/>}
    {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{uiMessage(message)}</p>}
    {!location ? <div className="rounded-2xl border bg-white p-8 text-center"><Store className="mx-auto text-rose-500" size={30} /><h2 className="mt-4 font-semibold">{loading ? ui("Loading your points of sale...") : ui("No point of sale assigned yet")}</h2><p className="mt-2 text-sm text-slate-500">{ui("The General Manager assigns an existing customer outlet under Sales / Outlet Reports / Outlet assignments.")}</p></div> : <>
      <section className="rounded-2xl border bg-white p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0 flex-1"><label className="text-xs font-medium text-slate-500" htmlFor="daily-outlet">{ui("Assigned point of sale")}</label><select id="daily-outlet" value={location.id} onChange={event => setSelected(event.target.value)} className="mt-2 block h-11 w-full max-w-md rounded-lg border bg-white px-3 text-sm font-semibold">{locations.map(row => <option key={row.id} value={row.id}>{row.customer_name} / {row.name}</option>)}</select><p className="mt-3 text-xs text-slate-500">{[location.address, location.town].filter(Boolean).join(', ') || location.customer_name}</p></div><CustomerMapLinks customer={location} /></div></section>
      {tab === 'performance' ? <section className="space-y-4"><h2 className="text-lg font-semibold">{ui("My performance this month")}</h2><div className="grid grid-cols-2 gap-3">{[[ui("Daily reports submitted"), performance.submitted], [ui("Reports reviewed"), performance.reviewed], [ui("Points reported today"), performance.reportedToday], [ui("Assigned points"), locations.length]].map(([label, value]) => <div key={label} className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-2 text-xl font-semibold">{value}</p></div>)}</div><section className="rounded-xl border bg-white p-4"><h3 className="font-semibold">{ui("Reported retail sales by product")}</h3><p className="mt-1 text-xs text-slate-500">{ui("From daily outlet reports. Management can review each report in the history.")}</p>{!performance.products.length && <p className="mt-3 text-sm text-slate-500">{ui("Submit your daily reports to see your progress here.")}</p>}{performance.products.map(product => <div key={product.key} className="mt-3 flex justify-between gap-3 border-t pt-3 text-sm"><span>{product.name}</span><strong>{formatQuantity(product.sold)} {product.unit}</strong></div>)}</section><section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4"><h3 className="font-semibold">{ui("Estimated rewards")}</h3><p className="mt-2 text-sm">{ui("A numerical reward program has not been configured for this role.")}</p>{source.employee?.bonus_plan && <p className="mt-2 whitespace-pre-wrap text-sm">{source.employee.bonus_plan}</p>}<p className="mt-2 text-xs text-slate-600">{ui("Your reports support performance review. Rewards require an agreed calculation and management approval.")}</p></section></section> : ['home','today','stock'].includes(tab) ? <section className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">{ui("Finished products at this outlet")}</h2><p className="mt-1 text-xs text-slate-500">{ui("Reported remaining stock after sales, deliveries and shelf checks.")}</p></div>{!preview && tab!=='stock' && <Button className="min-h-11" disabled={preview || loading || !products.length || location.daily_report_submitted} onClick={() => openDaily()}><ClipboardCheck size={16} className="mr-2" />{location.daily_report_submitted ? ui("Daily report submitted") : ui("Record closing report")}</Button>}</div>
        {deliveries.some(delivery => !delivery.shelf_check_id) && <button disabled={preview || loading} onClick={() => setTab('deliveries')} className="flex w-full items-start gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-left text-sm text-blue-900"><Truck size={20} className="mt-0.5 shrink-0" /><span><strong>{ui("Count shelves after restocking")}</strong><span className="mt-1 block text-xs leading-5">{deliveries.filter(delivery => !delivery.shelf_check_id).length}{ui(" recorded deliveries have no shelf check yet. Open Supplies & batches to see their quantities and batch numbers.")}</span></span></button>}
        {location.daily_report_submitted && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{ui("Today's closing report is submitted. New deliveries can still receive their own shelf check.")}</p>}
        {!products.length && <div className="rounded-2xl border border-dashed bg-white p-8 text-center"><Package className="mx-auto text-slate-400" size={30} /><p className="mt-3 text-sm font-medium">{ui("No confirmed supplies recorded here")}</p><p className="mt-2 text-xs leading-5 text-slate-500">{ui("The delivery must reference this exact customer point of sale before its products and batches appear.")}</p></div>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">{products.map(product => { const quantity = product.display_quantity ?? product.opening_quantity; return <article key={product.id} className="overflow-hidden rounded-2xl border bg-white"><ProductPhotoTag type={canReportFromPhoto ? "button" : undefined} aria-label={canReportFromPhoto ? ui('Report units sold: {0}',product.name) : ui('View reported stock for {0}',product.name)} disabled={canReportFromPhoto ? loading || location.daily_report_submitted || quantity<=0 : undefined} onClick={canReportFromPhoto ? () => openRetail(product) : undefined} className="flex h-36 w-full items-center justify-center bg-slate-50/70 p-4 transition hover:bg-rose-50 disabled:cursor-default"><ProductThumb product={product} size={115} /></ProductPhotoTag><div className="p-4"><h3 className="min-h-10 text-sm font-semibold leading-5">{product.name}</h3><p className="mt-3 text-lg font-bold">{formatQuantity(quantity)} <span className="text-xs font-normal text-slate-500">{product.unit_of_measure || product.storage_unit || ui("units")}</span></p><p className="mt-1 text-[11px] text-slate-500">{ui('Reported remaining')} · {ui('Sold today')}: {formatQuantity(product.today_sold_quantity || 0)}</p>{quantity === 0 && <p className="mt-2 text-xs font-semibold text-red-700">{ui("Stock-out / needs replenishment")}</p>}<p className="mt-3 border-t pt-2 text-[11px] leading-5 text-slate-500">{ui("Total supplied: ")}{formatQuantity(product.supplied_quantity ?? product.cumulative_supplied)} {product.unit_of_measure || product.storage_unit || ui("units")}{product.last_count_at && <><br />{ui('Counted ')}{product.last_count_quantity}{ui(" on ")}{formatDateTime(product.last_count_at)}</>}</p></div></article>; })}</div>
      </section> : tab === 'deliveries' ? <OutletDeliveryHistory deliveries={deliveries} preview={preview} loading={loading} onCount={preview ? undefined : openDelivery} /> : tab==='history' ? <OutletReportHistory key={JSON.stringify([source.employee?.id,location.id,preview,managing])}
        today={source.date} employeeId={source.employee?.id} locationId={location.id} reports={reports}
        products={source.products} preview={preview} canLoad={!preview || (managing && Boolean(source.employee?.id))}/> : null}
      {tab==='home'&&<DashboardTaskGrid label={ui('Point of sale tasks')} tasks={tasks.map(([key,label,icon])=>({key,label:ui(label),icon,primary:key==='today',onSelect:()=>setTab(key)}))}/>}
    </>}
    </>}
    {reporting && !preview && (reporting.type === 'retail' ? <OutletRetailSaleForm {...reporting} onClose={() => setReporting(null)} onDone={done}/> : reporting.type === 'delivery' ? <OutletShelfCheckForm key={reporting.delivery.key} {...reporting} onClose={() => setReporting(null)} onDone={done} /> : <OutletDailyReportForm key={reporting.location.id} location={reporting.location} products={reporting.products} snapshotKey={reporting.snapshotKey} initialProductId={reporting.focusProductId} onClose={() => setReporting(null)} onDone={done} />)}
  </div>;
}
