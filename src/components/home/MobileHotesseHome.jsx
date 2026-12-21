import React,{useState} from 'react';
import {ClipboardCheck,Users,History,MapPin,Truck} from 'lucide-react';
import {outletName} from '@/lib/outlet-report-labels';
import {Button} from '@/components/ui/button';
import {ui} from '@/lib/i18n';
import EmployeeEarningsMonth from '@/components/home/EmployeeEarningsMonth';
import HotesseEarnings from '@/components/outlets/HotesseEarnings';
import CustomerMapLinks from '@/components/customers/CustomerMapLinks';
import GoogleCustomerMap from '@/components/customers/GoogleCustomerMap';
import {hasCustomerLocation} from '@/lib/customer-location';
import {StaffDate,StaffMetrics,StaffSection,StaffModules,StaffRow} from './StaffMobileParts';

// Sleek accueil-hôtesse: assigned customer work and reports, never a sales entry.
export default function MobileHotesseHome({source,locations,reports,loading,preview,setSelected,setTab,openDaily}) {
  const [mapOpen,setMapOpen]=useState(false);
  const today=reports.filter(report=>report.visit_date===source.date && report.report_type==='daily_sales'&&['submitted','reviewed'].includes(report.status));
  const hasSupply=location=>Boolean(source.outletProducts?.[location.id]?.length);
  const pending=locations.filter(location=>hasSupply(location) && !location.daily_report_submitted);
  const openPoint=location=>{
    setSelected(location.id);
    if(!preview)openDaily(undefined,location);
    else setTab('today');
  };
  return <div data-sleek-screen="accueil-hotesse" className="space-y-5">
    <StaffDate date={source.date}/>
    <StaffMetrics ready={!loading} metrics={[{label:'Reports today',highlight:true,prominent:true,value:today.length},{label:'Reports to complete',warning:true,prominent:true,value:pending.length}]}/>
    <Button className="min-h-14 w-full gap-2" disabled={preview||loading||!locations.length} onClick={()=>openPoint(pending[0]||locations[0])}><ClipboardCheck size={19}/>{ui('Record today’s sales')}</Button>
    <StaffSection title="My assigned customers"><div className="divide-y overflow-hidden rounded-[22px] border bg-white">{locations.map(location=><div key={location.id} className="p-1"><StaffRow framed={false} title={outletName(location)} detail={[location.town,location.daily_report_submitted?ui('Daily report submitted'):hasSupply(location)?ui('Report to complete'):ui('No confirmed supplies recorded here')].filter(Boolean).join(' · ')} onClick={()=>openPoint(location)}/><div className="flex justify-end px-3 pb-2"><CustomerMapLinks customer={location}/></div></div>)}{!loading&&!locations.length&&<p className="p-4 text-sm text-muted-foreground">{ui('No point of sale assigned yet')}</p>}</div></StaffSection>
    <EmployeeEarningsMonth data={source}>{(earnings,month)=><HotesseEarnings earnings={earnings} month={month}/>}</EmployeeEarningsMonth>
    <StaffSection title="Modules"><StaffModules onSelect={key=>key==='map'?setMapOpen(true):setTab(key)} actions={[{key:'today',title:'Assigned customers',icon:Users},{key:'deliveries',title:'Supplies & batches',icon:Truck},{key:'history',title:'Reports',icon:History},{key:'map',title:'Map',icon:MapPin,disabled:!locations.some(hasCustomerLocation)}]}/></StaffSection>
    <details className="rounded-[22px] border bg-white p-3"><summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">{ui('Other tools')}</summary><StaffModules onSelect={setTab} actions={[{key:'stock',title:'Shelf stock',icon:ClipboardCheck},{key:'performance',title:'Performance & rewards',icon:History}]}/></details>
    {mapOpen&&<GoogleCustomerMap customers={locations.filter(hasCustomerLocation)} initialExpanded onClose={()=>setMapOpen(false)}/>}
  </div>;
}
