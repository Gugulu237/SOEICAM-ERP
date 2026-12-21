import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import CommercialEarnings from './CommercialEarnings';
import MobileCommercialHome from './MobileCommercialHome';
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useEffect, useState } from 'react';
import { ShoppingBag, Users, Wallet, BarChart3, Package, ClipboardList, RotateCcw, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ProductCatalog from '@/components/shared/ProductCatalog';
import CommercialDailySupplies from '@/components/field/CommercialDailySupplies';
import CommercialReturns from '@/components/field/CommercialReturns';
import CommercialCashSettlement from '@/components/field/CommercialCashSettlement';
import { commercialSnapshot } from '@/lib/employee-dashboard';
import { formatXAF } from '@/lib/formatters';
import FieldSaleForm from '@/views/FieldSaleForm';
import FieldInventoryCards from '@/components/field/FieldInventoryCards';
import MyStockOverview from '@/components/field/MyStockOverview';
import EmployeeStock from '@/views/EmployeeStock';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { eligibleStockRecipient, STOCK_RECIPIENT_ROLES } from '@/lib/stock-recipient';
import DashboardTaskGrid from '@/components/shared/DashboardTaskGrid';
import PageHeader from '@/components/shared/PageHeader';
import FieldCustomerRegistration from '@/components/field/FieldCustomerRegistration';
import CommercialCustomerList from './CommercialCustomerList';
import MobileInfo from '@/components/shared/MobileInfo';
import CommercialActivityReport from './CommercialActivityReport';
import {useNavigate} from '@/lib/router';
import SalesOrderForm from '@/views/SalesOrderForm';
import CentralDegustationForm from '@/components/distribution/CentralDegustationForm';
import CustomerCommissionReport from '@/components/employees/CustomerCommissionReport';

const tabs = [['new-sale','Record sale',ShoppingBag],['new-customer','Register a new customer',UserPlus],['supplies','Daily supplies',ClipboardList],['stock','Current stock',Package],['customers','Acquired customers',Users],['returns','Exchanges',RotateCcw],['cash','Cash',Wallet],['performance','Performance & rewards',BarChart3]];
const tabKey = value => value === 'requests' ? 'stock' : value;

export default function CommercialDashboard({ data, actorEmployee, preview = false, loading = false, managing = false, showReadOnlyNotice = true, hideMobileHero = false, section = 'workspace', activeTab, onTabChange, openFromLink = false, initialCustomerId = '', onClearEntry, onRefresh, onEntryChange, onBackToMenu, allowedModules }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
  const auth = useCurrentUser();
  const phone=usePhoneLayout();
  const navigate=useNavigate(),central=data?.centralized_inventory?.enabled===true||auth.user?.centralized_inventory?.enabled===true;
  const menuTabs=central?[...tabs.map(([key,label,icon])=>[key,key==='stock'?'Company stock':key==='performance'?'Customer commissions':label,icon]),['degustation','Record Dégustation',Package]]:tabs;
  const ownStock = !preview && !managing && data?.readOnly !== true && !auth.loading && !auth.error && !!auth.user?.id
    && STOCK_RECIPIENT_ROLES.includes(auth.principalRole) && eligibleStockRecipient(auth.employee)
    && (!data?.employee?.id || data.employee.id === auth.employee.id) && (!actorEmployee?.id || actorEmployee.id === auth.employee.id);
  const [commissionMonth,setCommissionMonth]=useState('');
  const [localTab, setLocalTab] = useState('home');
  const requested = section === 'performance' ? 'performance' : tabKey(activeTab || (localTab==='home' && section === 'pos' ? 'sales' : undefined));
  const modules=data?.allowedModules || allowedModules;
  const canCustomers=!modules||modules.includes('customers');
  const chosen = ['home','sales',...menuTabs.map(([key])=>key)].includes(requested) ? requested : localTab;
  const tab = !canCustomers && ['customers','new-customer'].includes(chosen) ? 'home' : chosen;
  const setTab = value => onTabChange ? onTabChange(value) : setLocalTab(value);
  const openCommission=month=>{setCommissionMonth(month);setTab('performance');};
  const backToMenu=()=>onBackToMenu?onBackToMenu():setTab('home');
  const [entry, setEntry] = useState(null), [recorded, setRecorded] = useState(null), [history, setHistory] = useState(false);
  const [registrationBusy,setRegistrationBusy]=useState(false);
  const [giveaway,setGiveaway]=useState(false);
  useEffect(() => { onEntryChange?.((tab==='new-sale'||tab==='new-customer') && !managing); }, [tab,managing,onEntryChange]);
  const summary = commercialSnapshot(data);
  const ready = !!data?.employee && (!data.employee.status || data.employee.status === 'active') && !loading;
  // Entry loads its own customers and delivery stock. A slow dashboard report
  // must not prevent an authenticated active Commercial from opening the form.
  const salesEmployee = actorEmployee || data?.employee;
  const canRecordSale = !preview && !managing && !!salesEmployee?.id && (!salesEmployee.status || salesEmployee.status === 'active');
  useEffect(() => { if (section === 'pos' && openFromLink && canRecordSale) { setEntry({ customerId: initialCustomerId }); setTab('new-sale'); } }, [section, openFromLink, initialCustomerId, canRecordSale]);
  const openSale = (options = {}) => { if (canRecordSale) {if(central){navigate('/my-stock/new'+(options.customerId?'?customer='+encodeURIComponent(options.customerId):''));return;}setEntry(options);setTab('new-sale');} };
  // A management bookmark must never mount employee entry components.
  if (managing) return <CommercialActivityReport showReadOnlyNotice={showReadOnlyNotice} hideMobileHero={hideMobileHero} data={data} loading={loading} activeTab={activeTab} onTabChange={onTabChange} onBackToMenu={onBackToMenu}/>;
  if(central&&['new-sale','returns'].includes(tab)&&canRecordSale)return <SalesOrderForm ownIssuedStock/>;
  if (tab === 'new-sale' && canRecordSale) return <section className="rounded-2xl border bg-white p-4 sm:p-5"><FieldSaleForm embedded commercialId={salesEmployee.id} commercialName={salesEmployee.full_name} saleId={entry?.saleId} initialCustomerId={entry?.customerId || ''} initialProductId={entry?.productId || ''} initialQuantity={entry?.quantity ?? ''} initialPaymentType={entry?.paymentType || ''} onCancel={() => { setEntry(null); onClearEntry?.(); backToMenu(); }} onDone={result => { setEntry(null); onClearEntry?.(); setTab('supplies'); setRecorded(result); onRefresh?.(); }} /></section>;
  const runs = (data?.runs || []).filter(run => run.can_supply);
  return <div className="min-w-0 space-y-4">
    {tab === 'home' && phone && <MobileCommercialHome data={data} ready={ready} preview={preview} canRecordSale={canRecordSale} canCustomers={canCustomers} openSale={openSale} setTab={setTab} onCommission={openCommission} menuTabs={menuTabs} onModuleSelect={key=>key==='degustation'?setGiveaway(true):setTab(key)}/>}
    {tab === 'home' && !phone && ownStock && <Button className="h-11 w-full sm:w-auto" aria-label={ui('Record sale')} disabled={!canRecordSale} onClick={() => openSale()}><ShoppingBag size={18} className="mr-2" />{ui('Record sale')}</Button>}
    {tab === 'home' && !phone && ready && <CommercialEarnings data={data} onDetails={openCommission}/>}
    {tab === 'home' && !phone && ownStock && <MyStockOverview />}
    {tab==='home'?!phone&&<DashboardTaskGrid label={ui('Commercial tasks')} tasks={menuTabs.filter(([key])=>(!ownStock||key!=='new-sale')&&(!['customers','new-customer'].includes(key)||canCustomers)).map(([key,label,icon])=>({key,label:ui(label),icon,primary:key==='new-sale',disabled:['new-sale','new-customer','degustation'].includes(key)&&!canRecordSale,onSelect:()=>key==='new-sale'?openSale():key==='degustation'?setGiveaway(true):setTab(key)}))}/>:<PageHeader title={ui(menuTabs.find(([key])=>key===tab)?.[1]||'Sales')} back={{onClick:backToMenu,label:ui('Commercial Agent dashboard'),disabled:registrationBusy}}/>}
    {tab==='new-customer'&&canRecordSale&&canCustomers&&<section className="rounded-2xl border bg-white p-4 sm:p-5"><FieldCustomerRegistration commercialId={salesEmployee.id} onBusyChange={setRegistrationBusy} onCancel={backToMenu} onSaved={customer=>{setRegistrationBusy(false);onRefresh?.();openSale({customerId:customer.id});}}/></section>}
    {tab==='supplies'&&(central?<EmployeeStock embedded initialTab="sales"/>:<CommercialDailySupplies employeeId={data?.employee?.id} today={data?.date} preview={preview} onOpenSale={saleId=>openSale({saleId})}/>)}
    {recorded && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{recorded.sale.sale_number}: {recorded.submitted ? ui("Posted to company Sales. Vehicle stock and customer balance are updated.") : ui("Draft saved. Stock has not moved.")}</p>}
    {tab === 'sales' && central&&<EmployeeStock embedded/>}
    {tab === 'sales' && !central&&<section className="space-y-4 rounded-2xl border bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold sm:text-xl">{ui("Record sale")}</h2><MobileInfo title={ui("Record sale")} desktopClassName="mt-1 text-sm text-slate-500"><p>{ui("Tap a product, enter quantities, then collect cash or record credit.")}</p></MobileInfo></div><div className="flex gap-2"><Button variant="outline" aria-pressed={history} onClick={() => setHistory(value => !value)}><ClipboardList size={16} className="mr-2" />{history ? ui("Products") : ui("Sales history")}</Button><Button disabled={!canRecordSale} onClick={() => openSale()}><ShoppingBag size={17} className="mr-2" />{ui("Record sale")}</Button></div></div>
      {!history && <>{runs.map(run => <p key={run.id} className="text-xs text-slate-500">{run.vehicle_name} / {run.driver_name} / {run.dispatch_number}</p>)}{(data?.runs || []).filter(run => run.stock_error).map(run => <p role="alert" key={run.id} className="rounded-lg bg-slate-50 p-3 text-sm text-slate-900">{run.dispatch_number}: {run.stock_error}</p>)}<ProductCatalog products={summary.stock} selecting hidePrice={false} disabled={preview || !ready} onQuantityChange={(product,quantity)=>{if(quantity!==null)openSale({productId:product.id,quantity});}} quantityLabel={ui('Units sold')} renderDetails={product => <p className="text-sm font-semibold">{formatXAF(product.selling_price)} / {product.unit_of_measure || product.storage_unit || ui("unit")}</p>} emptyMessage={ready ? ui("No finished products available. Ask Distribution to load your vehicle.") : ui("Loading vehicle stock...")} /></>}
      {history && <CommercialDailySupplies employeeId={data?.employee?.id} today={data?.date} preview={preview} onOpenSale={saleId => openSale({ saleId })} />}
    </section>}
    {tab === 'returns' && !central&&<div className="rounded-2xl border bg-white p-4 sm:p-5"><CommercialReturns employeeId={data?.employee?.id} preview={preview} onChanged={onRefresh} /></div>}
    {tab === 'customers' && canCustomers && <CommercialCustomerList customers={data?.customers} canOpen={!preview}/>}
    {tab === 'stock' && (ownStock ? <EmployeeStock embedded /> : <FieldInventoryCards employeeId={data?.employee?.id} enabled={ready && !preview} />)}
    {tab === 'cash' && <CommercialCashSettlement days={data?.cashDays || []} ready={ready} commercialId={data?.employee?.id} commercialName={data?.employee?.full_name} preview={preview} onRefresh={onRefresh}/>}
    {tab === 'performance' && <CustomerCommissionReport embedded initialMonth={commissionMonth}/>}
    {giveaway&&central&&canRecordSale&&<CentralDegustationForm onClose={()=>setGiveaway(false)} onSaved={()=>{setGiveaway(false);onRefresh?.();}}/>}
  </div>;
}
