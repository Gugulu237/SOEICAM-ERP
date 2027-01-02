import React,{useState} from 'react';
import {ClipboardCheck,Users,History,MapPin,Truck} from 'lucide-react';
import {outletName,reportStatusLabel} from '@/lib/outlet-report-labels';
import {ui} from '@/lib/i18n';
import EmployeeEarningsMonth from '@/components/home/EmployeeEarningsMonth';
import HotesseEarnings from '@/components/outlets/HotesseEarnings';
import CustomerMapLinks from '@/components/customers/CustomerMapLinks';
import GoogleCustomerMap from '@/components/customers/GoogleCustomerMap';
import {hasCustomerLocation} from '@/lib/customer-location';
import {StaffDate,StaffMetrics,StaffSection,StaffModules,StaffRow} from './StaffMobileParts';

// Sleek accueil-hôtesse: assigned customer work and reports, never a sales entry.
export default function MobileHotesseHome({source,locations,reports,loading,preview,setSelected,setTab,pending,chooseReport,reportAction}) {
  const [mapOpen,setMapOpen]=useState(false);
  const today=reports.filter(report=>report.visit_date===source.date && report.report_type==='daily_sales'&&['submitted','reviewed'].includes(report.status));
  const hasSupply=location=>Boolean(source.outletProducts?.[location.id]?.length);
  const openPoint=(location,choice)=>{
    setSelected(location.id);
    if (!preview && choice) chooseReport(choice);
    else setTab('today');
  };
  return <div data-sleek-screen="accueil-hotesse" className="space-y-5">
    <StaffDate date={source.date}/>
    {reportAction}
    <StaffMetrics ready={!loading} metrics={[{label:'Reports today',highlight:true,prominent:true,value:today.length},{label:'Reports to complete',warning:true,prominent:true,value:pending.length}]}/>
    <StaffSection title="My assigned customers"><div className="divide-y overflow-hidden rounded-xl border bg-white">
      {locations.map(location=>{
        const choice=pending.find(item=>item.location.id===location.id);
        const state=choice?.report?ui(reportStatusLabel(choice.report.status)):choice?ui('Report to complete')
          :location.daily_report_submitted||today.some(report=>report.location_id===location.id)?ui('Daily report submitted')
          :!hasSupply(location)?ui('No confirmed supplies recorded here'):'';
        return <div key={location.id} className="p-1">
          <StaffRow framed={false} title={outletName(location)} detail={[location.town,state].filter(Boolean).join(' · ')} onClick={()=>openPoint(location,choice)}/>
          <div className="flex justify-end px-3 pb-2"><CustomerMapLinks customer={location}/></div>
        </div>;
      })}
      {!loading&&!locations.length&&<p className="p-4 text-sm text-muted-foreground">{ui('No point of sale assigned yet')}</p>}
    </div></StaffSection>
    <EmployeeEarningsMonth data={source}>{(earnings,month)=><HotesseEarnings earnings={earnings} month={month}/>}</EmployeeEarningsMonth>
    <StaffSection title="Modules"><StaffModules onSelect={key=>key==='map'?setMapOpen(true):setTab(key)} actions={[{key:'today',title:'Assigned customers',icon:Users},{key:'deliveries',title:'Supplies & batches',icon:Truck},{key:'history',title:'Reports',icon:History},{key:'map',title:'Map',icon:MapPin,disabled:!locations.some(hasCustomerLocation)}]}/></StaffSection>
    <details className="rounded-[22px] border bg-white p-3"><summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">{ui('Other tools')}</summary><StaffModules onSelect={setTab} actions={[{key:'stock',title:'Shelf stock',icon:ClipboardCheck},{key:'performance',title:'Performance & rewards',icon:History}]}/></details>
    {mapOpen&&<GoogleCustomerMap customers={locations.filter(hasCustomerLocation)} initialExpanded onClose={()=>setMapOpen(false)}/>}
  </div>;
}
