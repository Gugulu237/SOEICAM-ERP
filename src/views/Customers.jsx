
/* localized-messages */
import { sourceMessage, uiMessage } from '@/lib/i18n';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import {hasCustomerLocation} from '@/lib/customer-location';
import { usePhoneLayout } from '@/hooks/usePhoneLayout';
import React, { useState, useEffect, useCallback, useMemo } from "react";
import { usePageState } from '@/lib/navigation-context';
import { erp } from "@/api/erpClient";
import { Link,useNavigate,useSearchParams } from "@/lib/router";
import { useMenuBack } from '@/hooks/useMenuBack';
import dynamic from 'next/dynamic';
import { readAll } from '@/lib/field-pos';

import PageHeader from "@/components/shared/PageHeader";


import {directoryIndex,matchingCustomers} from '@/lib/customer-directory';
import useCustomerDirectoryIndex from '@/components/customers/useCustomerDirectoryIndex';
import CustomerDirectoryFilters from '@/components/customers/CustomerDirectoryFilters';
import HotesseCustomerDirectory from '@/components/customers/HotesseCustomerDirectory';
import HotesseAssignments from '@/components/outlets/HotesseAssignments';
import CustomerBranchSwitcher from '@/components/customers/CustomerBranchSwitcher';
import CustomerGroupedList from "@/components/customers/CustomerGroupedList";
import CustomerCollectionDialog from "@/components/customers/CustomerCollectionDialog";
import CustomerGpsDialog from "@/components/customers/CustomerGpsDialog";
import { canCaptureCustomerGps } from "@/components/customers/CustomerGpsButton";
import { useCurrentUser } from '@/hooks/useCurrentUser';
import useCustomerPaymentStatus from '@/components/customers/useCustomerPaymentStatus';
import CustomerPaymentSummary from '@/components/customers/CustomerPaymentSummary';
import CustomerOpeningBalance from '@/components/customers/CustomerOpeningBalance';
import CustomerReceivePayment from '@/components/customers/CustomerReceivePayment';
import CustomerInfo from '@/components/customers/CustomerInfo';
import MobileCustomerHeader from '@/components/customers/MobileCustomerHeader';
import {useDeliveryZoneOptions} from '@/components/customers/DeliverySetupFields';
import PartnerDetail from "@/components/customers/PartnerDetail";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, Users, MapPin, Map as MapIcon, UserPlus, Search, Pencil, BarChart3 } from "lucide-react";
const CustomerTasks=dynamic(()=>import('@/components/customers/CustomerTasks'));

const CustomerDeliveryZones=dynamic(()=>import('@/components/customers/CustomerDeliveryZones'));
const CustomerMapWorkspace=dynamic(()=>import('@/components/customers/CustomerMapWorkspace'));
const viewOptions=[{value:'list',icon:Users,get label(){return ui('View customers');}},{value:'zones',icon:MapPin,get label(){return ui('Delivery zones');}},{value:'map',icon:MapIcon,get label(){return ui('Map');}}];

function CustomerSalesReportLink({ session }) {
  const role = session.principalRole || session.role;
  if (session.loading || role === 'commercial' || !(session.allowedModules?.includes('sales_reports') ?? (role === 'admin'))) return null;
  return <Link to="/sales-reports?report=customers" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium text-primary hover:underline">
    <BarChart3 size={17} aria-hidden="true"/>{ui('Sales by customer')}
  </Link>;
}

export default function Customers() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const phone=usePhoneLayout();
  const [params,setParams]=useSearchParams(),navigate=useNavigate();
  const session=useCurrentUser();
  const {role,employee,loading}=session;
  const backToMenu=useMenuBack('/customers');
  const options=role==='commercial'?viewOptions.filter(option=>option.value!=='zones'):viewOptions;
  const requested=params.get('view');
  const hasDetail=params.has('customer')||params.has('new')||params.has('parent');
  const view=options.some(o=>o.value===requested)?requested:hasDetail||['table','visual','removed','acquisitions','report'].includes(requested)?'list':phone?'list':'home';
  const setView=value=>setParams(new URLSearchParams({view:value}));
  const openCustomer=id=>{const next=new URLSearchParams(params);next.set('view','list');next.set('customer',id);setParams(next);};
  const canRegister=role!=='commercial'||Boolean(employee?.id&&(!employee.status||employee.status==='active'));
  const addCustomer=()=>role==='commercial'?setParams(new URLSearchParams({view:'list',new:'1'})):navigate('/customers/new');
  if(loading)return <p role="status">{ui('Loading customers...')}</p>;
  if((session.principalRole||role)==='hotesse')return <HotesseCustomerDirectory session={session}/>;
  if(view==='home')return <div className="min-w-0 space-y-5">
    <PageHeader title={ui('Customers')}/>
    <nav aria-label={ui('Customer sections')} className="mx-auto grid max-w-5xl grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
      {[...options,...(canRegister?[{value:'new',icon:UserPlus,label:ui('Add customer')}]:[])].map(option=>{const Icon=option.icon;return <button type="button" key={option.value} aria-label={option.label} onClick={()=>option.value==='new'?addCustomer():setView(option.value)} className="group flex min-h-40 min-w-0 flex-col items-center justify-center gap-4 rounded-2xl border border-slate-200 bg-white px-3 py-6 text-center shadow-sm transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 sm:min-h-48">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon size={28} strokeWidth={1.7} aria-hidden="true"/></span>
        <span className="break-words text-sm font-semibold text-slate-900 sm:text-base">{option.label}</span>
      </button>;})}
    </nav>
    <div className="mx-auto max-w-5xl"><CustomerSalesReportLink session={session}/></div>
  </div>;
  return <div className="min-w-0 space-y-4">
    {view==='map'?<>{phone?<MobileCustomerHeader title={ui('Customer map')} subtitle={ui('Delivery zones')} back={{onClick:backToMenu,label:ui('Back to customers')}} actions={<nav aria-label={ui('Customer views')} className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1"><button type="button" aria-current="page" className="min-h-10 rounded-lg border bg-white px-3 text-xs font-semibold">{ui('Map')}</button><button type="button" onClick={()=>setView('list')} className="min-h-10 rounded-lg px-3 text-xs font-semibold text-muted-foreground">{ui('List')}</button></nav>}/>:<PageHeader title={ui('Map')} back={{onClick:backToMenu,label:ui('Customers menu')}}/>}<CustomerMapWorkspace onClose={backToMenu} onOpenCustomer={openCustomer}/></>:role==='commercial'?<CustomerTasks directory back={{onClick:backToMenu,label:ui('Customers menu')}}/>:view==='list'?<CustomerDirectory selectedId={params.get('customer')} back={phone?undefined:{onClick:backToMenu,label:ui('Customers menu')}}/>:<><PageHeader back={{onClick:backToMenu,label:ui('Customers menu')}} title={ui('Delivery zones')} subtitle={<CustomerInfo title={ui('Delivery zones')}>{ui('Delivery zones, outlet locations and GPS coverage')}</CustomerInfo>}/><CustomerDeliveryZones onOpenCustomer={openCustomer}/></>}
  </div>;
}

export function CustomerDirectory({selectedId,back}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const phone=usePhoneLayout();
  const [zone,setZone]=usePageState('customer-directory:zone','',{scope:'path'});
  const [host,setHost]=usePageState('customer-directory:host','',{scope:'path'});
  const [agent,setAgent]=usePageState('customer-directory:agent','',{scope:'path'});
  const zoneOptions=useDeliveryZoneOptions();
  const [params,setParams]=useSearchParams();
  const backToList=useMenuBack('/customers?view=list');
  const [records, setCustomers] = useState([]);
  const customers = useMemo(()=>records.filter(row=>!row.customer_removed_at),[records]);
  const [locations, setLocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error,setError]=useState('');
  const [selected, setSelected] = useState(null);
  const selectCustomer=(customer, keepTab = false)=>{
    setSelected(customer);
    const next=new URLSearchParams(params);
    next.set('view','list');
    if (!keepTab) next.delete('tab');
    customer ? next.set('customer',customer.id) : next.delete('customer');
    setParams(next);
  };
  const switchBranch=customer=>selectCustomer(customer,true);
  const [search, setSearch] = usePageState("customer-directory:search", "");
  const navigate = useNavigate();
  const session = useCurrentUser();
  const metadata=useCustomerDirectoryIndex(session);
  const { isAdmin, isCommercial, role } = session;
  const canCollect=['admin','employee','commercial','cashier'].includes(role)&&!session.loading;
  const canReport=['admin','employee','commercial'].includes(role)&&!session.loading;
  const canEditGps = canCaptureCustomerGps(session);
  const [gpsTarget, setGpsTarget] = useState(null), [notice, setNotice] = useState('');
  const editGps = (customer, location) => { setNotice(''); setGpsTarget({ customer, location }); };
  const savedGps = ({kind, record}) => {
    if(kind==='location') setLocations(rows=>rows.map(row=>row.id===record.id?{...row,...record}:row));
    else {setCustomers(rows=>rows.map(row=>row.id===record.id?{...row,...record}:row));setSelected(row=>row?.id===record.id?{...row,...record}:row);}
    setGpsTarget(null);setNotice(ui('GPS location saved.'));
  };
  const [receiptCustomer, setReceiptCustomer] = useState(null);
  const [receiptRevision,setReceiptRevision] = useState(0);
  const paymentStatus = useCustomerPaymentStatus(customers, isAdmin);

  const load = useCallback(async () => {
    setError('');
    try {
    const [cs, ls] = await Promise.all([
      readAll(erp.entities.Customer),
      readAll(erp.entities.CustomerLocation,{ is_active: true }),
    ]);
    setCustomers(cs);
    setLocations(ls);
    setSelected(sel => sel ? cs.find(c => c.id === sel.id) || null : null);
    }catch(e){setError(e.message || sourceMessage("Customer records could not load."));}finally{setLoading(false);}
  }, []);

  function receiptPosted(){
    setReceiptCustomer(null);
    setNotice(ui('Payment posted directly to treasury'));
    setReceiptRevision(n=>n+1);
    load();
  }
  useEffect(() => { load(); }, [load]);
  useEffect(()=>{setSelected(selectedId ? customers.find(c=>c.id===selectedId) || null : null);},[selectedId,customers]);

  const locationsByCustomer = locations.reduce((acc, l) => {
    (acc[l.customer_id] = acc[l.customer_id] || []).push(l);
    return acc;
  }, {});

  // Sub-partners grouped under their main partner.
  const childrenByParent = customers.reduce((acc, c) => {
    if (!c.parent_id) return acc;
    (acc[c.parent_id] = acc[c.parent_id] || []).push(c);
    return acc;
  }, {});
  const customerById=new Map(customers.map(customer=>[customer.id,customer]));
  const selectedParent=customerById.get(selected?.parent_id) || null;
  const startCustomerSale=()=>{
    const useHeadquarters=isAdmin && selectedParent?.is_active!==false && selectedParent?.financial_centralization_mode==='centralized';
    const query=new URLSearchParams(isCommercial?{section:'pos',new:'1'}:{});
    query.set('customer',useHeadquarters?selectedParent.id:selected.id);
    if(useHeadquarters)query.set('location',selected.id);
    navigate((isCommercial?'/commercial':'/sales/new')+'?'+query);
  };
  const zones=zoneOptions.data?.zones||[];
  const index=directoryIndex(customers,locations,metadata.data?.people,zones);
  const filtered=matchingCustomers(index,{search,zone,host,agent});

  if (loading) return <div><PageHeader title={ui('Customers')} back={selectedId?{onClick:backToList,label:ui('Back to customers')}:back}/><div role="status" aria-label={ui('Loading customers...')} className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-primary rounded-full animate-spin" /></div></div>;

  return (
    <div>
      {phone?<MobileCustomerHeader title={selected?.business_name||ui('Customers')} subtitle={selected?[ui(selected.parent_id?'Branch':'Main customer'),selected.neighbourhood||selected.town].filter(Boolean).join(' · '):ui('{0} customers',customers.length)} back={selectedId?{onClick:backToList,label:ui('Back to customers')}:back} actions={<>
        {!selectedId&&<button type="button" aria-label={ui('Map')} onClick={()=>setParams({view:'map'})} className="flex h-12 w-12 items-center justify-center rounded-xl border bg-white"><MapIcon size={20}/></button>}
        {selectedId?(canReport&&<button type="button" aria-label={ui('Edit customer')} onClick={()=>navigate('/customers/'+selectedId)} className="flex h-12 w-12 items-center justify-center rounded-xl border bg-white"><Pencil size={20}/></button>):<button type="button" aria-label={ui('Add customer')} onClick={()=>navigate('/customers/new')} className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-white"><Plus size={20}/></button>}
      </>}/>:<PageHeader
        back={selectedId?{onClick:backToList,label:ui('Back to customers')}:back}
        title={selected?.business_name || ui("Customers")}
        subtitle={!selectedId ? ui('{0} customers',customers.length) : undefined}
        actions={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {phone&&!selectedId&&<Button variant="outline" onClick={()=>setParams({view:'map'})} aria-label={ui('Map')}><MapIcon size={18}/><span className="ml-2">{ui('Map')}</span></Button>}
            {phone&&selectedId&&canReport?<Button variant="outline" onClick={()=>navigate('/customers/'+selectedId)} aria-label={ui('Edit customer')}><Pencil size={18}/></Button>:<Button onClick={() => navigate("/customers/new")} aria-label={ui('Add customer')}><Plus size={16} className="mr-1" /><span>{ui("Add customer")}</span></Button>}
          </div>
        }
      />}

      {error&&<p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{uiMessage(error)} <button className="underline" onClick={load}>{ui("Retry")}</button></p>}
      {notice&&<p role="status" className="mb-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      {gpsTarget&&<CustomerGpsDialog key={gpsTarget.location?.id||gpsTarget.customer.id} {...gpsTarget} onClose={()=>setGpsTarget(null)} onSaved={savedGps}/>}
      {!selected?<div className="mx-auto max-w-4xl space-y-3">
        <div className="relative"><Search size={17} className="pointer-events-none absolute left-3 top-3.5 text-slate-400"/><Input aria-label={ui('Find a customer')} placeholder={ui('Search customer, branch or location')} value={search} onChange={event=>setSearch(event.target.value)} className="h-11 bg-white pl-10"/></div>
        {phone&&<nav aria-label={ui('Filter customers by zone')} className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">{[{id:'',name:ui('All zones')},{id:'unassigned',name:ui('Unassigned')},...zones].map(item=><button type="button" key={item.id} aria-pressed={zone===item.id} onClick={()=>setZone(item.id)} className={'min-h-11 shrink-0 rounded-xl border px-3 text-xs font-semibold '+(zone===item.id?'border-primary bg-primary text-white':'bg-white text-slate-600')}>{item.name}</button>)}</nav>}
        {phone&&zoneOptions.isError&&<p role="alert" className="text-xs text-muted-foreground">{ui('Zone names could not load. ')}<button type="button" className="underline" onClick={()=>zoneOptions.refetch()}>{ui('Retry')}</button></p>}
        <CustomerDirectoryFilters index={index} zones={zones} zone={zone} onZone={phone?null:setZone} host={host} onHost={setHost} agent={agent} onAgent={setAgent} matches={filtered.length} onClear={search||zone||host||agent?()=>{setSearch('');setZone('');setHost('');setAgent('');}:undefined}/>
        {metadata.isError&&<p role="alert" className="text-xs">{ui('Staff filters could not load.')} <button className="underline" onClick={()=>metadata.refetch()}>{ui('Retry')}</button></p>}
        <CustomerSalesReportLink session={session}/>
        <CustomerGroupedList key={[search,zone,host,agent].join('|')} strictMatches={Boolean(zone||host||agent)} customers={customers} matchingIds={filtered.map(c=>c.id)} search={search} showBilling={canCollect} onOpen={selectCustomer} mapPointFor={customer=>(locationsByCustomer[customer.id]||[]).find(hasCustomerLocation)||customer}/>
      </div>:<div className="min-w-0">
            {selected ? (
              <>
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <CustomerBranchSwitcher customer={selected} customers={customers} onSelect={switchBranch}/>
                {session.user?.role==='admin'&&<HotesseAssignments key={selected.id} customerId={selected.id} onSaved={()=>{load();metadata.refetch();}}/>}
              </div>
              {isAdmin && selected.acquired_by_name && <section className="mb-4 rounded-xl border bg-white p-4 text-sm"><p>{ui("Acquired by ")}<strong>{selected.acquired_by_name}</strong> / {selected.acquisition_date}</p>{selected.registered_by_name && <p className="mt-1 text-xs text-slate-500">{ui("Registered by ")}{selected.registered_by_name}</p>}<p className="mt-1 text-xs text-slate-500">{ui("Acquisition: ")}{(selected.acquisition_verified || 'pending').replaceAll('_', ' ')}</p></section>}

              <PartnerDetail
                key={selected.id}
                partner={selected}
                receiptRevision={receiptRevision}
                onSale={(isAdmin||isCommercial)?startCustomerSale:undefined}
                onReceive={canCollect?()=>setReceiptCustomer(selected):undefined}
                canReportSpoilage={canReport}
                paymentSummary={isAdmin?<><CustomerOpeningBalance key={selected.id} customer={selected} onSaved={()=>{load();paymentStatus.refetch();}}/><CustomerPaymentSummary customer={selected} summary={paymentStatus.data?.[selected.id]} error={paymentStatus.isError} onRetry={()=>paymentStatus.refetch()}/></>:null}
                onEditGps={canEditGps?editGps:undefined}
                onChanged={load}
                subPartners={childrenByParent[selected.id] || []}
                parentPartner={selectedParent}
                locationsByCustomer={locationsByCustomer}
                onSelect={switchBranch}
              />
              </>
            ) : null}
        </div>}
      {canCollect&&receiptCustomer&&(role==='cashier'?<CustomerReceivePayment key={receiptCustomer.id} customer={receiptCustomer} onClose={()=>setReceiptCustomer(null)} onDone={receiptPosted}/>:<CustomerCollectionDialog key={receiptCustomer.id} customer={receiptCustomer} onClose={()=>setReceiptCustomer(null)} onDone={receiptPosted}/>)}
    </div>
  );
}
