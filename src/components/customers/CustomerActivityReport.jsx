'use client';
import React,{useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {usePageState} from '@/lib/navigation-context';
import {ui,uiMessage} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {Link} from '@/lib/router';
import StatusBadge from '@/components/shared/StatusBadge';
import {businessDate} from '@/lib/business-date';
import {formatDate,formatQuantity,formatXAF} from '@/lib/formatters';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';

export function useCustomerReportPeriod(customer) {
  const today=businessDate();
  return usePageState('customer-report-period:'+(customer.parent_id||customer.id),{from:today.slice(0,7)+'-01',to:today},{scope:'path'});
}

async function fetchActivity(id,locationId,period,signal) {
  const query=new URLSearchParams({from:period.from||'',to:period.to||''});
  if(locationId)query.set('location',locationId);
  const result=await fetch('/api/customers/'+encodeURIComponent(id)+'/activity?'+query,{signal,cache:'no-store'});
  const data=await result.json();
  if(!result.ok)throw Error(data.error||'Customer activity could not load.');
  return data;
}

const reportTypes = {sales:'Posted sales',invoices:'Invoices and balances',deliveries:'Delivered products',daily:'Daily retail reports'};

function RecordLines({lines,daily}) {
  return <ul className="mt-2 space-y-1 border-l-2 pl-3 text-sm">{lines.map((line,i)=><li key={i}>
    <span className="font-medium">{line.name}</span>{' · '}{formatQuantity(line.quantity)} {line.unit}
    {daily&&<> {ui('sold')}{' · '}{ui('Closing stock')} {formatQuantity(line.closing)}
      {Number(line.damaged)>0&&<> · {ui('Damaged')} {formatQuantity(line.damaged)}</>}
      {line.amount!=null&&<> · {formatXAF(line.amount)}</>}</>}
    {line.lot&&<> · {ui('Batch')} {line.lot}</>}
  </li>)}</ul>;
}

function Records({data,customer,kind,names}) {
  const [limit,setLimit]=useState(20);
  const rows=(kind==='sales'||kind==='invoices')?data.finance[kind]:data[kind];
  if(!rows.length)return <p className="p-3 text-sm text-muted-foreground">{ui('No records in this period.')}</p>;
  return <><ul className="divide-y">{rows.slice(0,limit).map(row=>{
    const invoice=kind==='invoices'&&row.printable?row.id:row.invoice_id;
    const name=names.get(row.customer_id);
    return <li key={row.id} className="p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0"><div className="font-semibold">
          {invoice?<Link className="text-primary underline" to={'/customers/'+encodeURIComponent(customer.id)+'/invoices/'+encodeURIComponent(invoice)+'?from=activity'}>{row.reference}</Link>
            :row.reference||row.employee||ui('Daily retail report')}
        </div><p className="text-xs text-muted-foreground">{[formatDate(row.date),name,row.point!==name?row.point:''].filter(Boolean).join(' · ')}</p></div>
        {row.amount!=null&&<strong className="tabular-nums">{formatXAF(row.amount)}</strong>}
      </div>
      {kind==='invoices'&&<div className="mt-1 flex flex-wrap items-center gap-2 text-xs">{row.status&&<StatusBadge status={row.status}/>}<span>{ui('Outstanding')} · {formatXAF(row.balance)}</span></div>}
      {kind==='sales'&&<span className="text-xs text-muted-foreground">{ui(row.source)}</span>}
      {kind==='daily'&&<p className="mt-1 text-xs">{ui(row.previous_confirmation?'Last confirmed version':row.confirmed?'Confirmed':row.status==='reviewed'?'Price confirmation required':row.status==='submitted'?'Submitted':row.status)}</p>}
      {row.lines?.length>0&&<details className="mt-1"><summary className="cursor-pointer py-1 text-sm text-primary">{ui('Products')} ({row.lines.length})</summary>
        <RecordLines lines={row.lines} daily={kind==='daily'}/></details>}
    </li>;
  })}</ul>{rows.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+20)} className="min-h-11 px-3 text-sm text-primary">{ui('Show more')}</button>}</>;
}

function ProfileResults({data,customer,onSelect}) {
  const [selection,setSelection]=useState(data.finance?'sales':'deliveries');
  const kind=!data.finance&&(selection==='invoices'||selection==='sales')?'deliveries':selection;
  const names=new Map(data.branches.map(branch=>[branch.id,branch.name]));
  const values={sales:formatXAF(data.totals.sales),invoices:formatXAF(data.totals.outstanding),deliveries:String(data.totals.deliveries),daily:formatXAF(data.totals.confirmed_retail)};
  const labels={sales:'Posted sales',invoices:'Outstanding on period invoices',deliveries:'Deliveries',daily:'Confirmed retail sales'};
  return <div className="space-y-3">
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{Object.keys(reportTypes).filter(key=>data.finance||['deliveries','daily'].includes(key)).map(key=>
      <button type="button" key={key} aria-pressed={kind===key} aria-label={ui(labels[key])+' · '+values[key]} onClick={()=>setSelection(key)}
        className={'min-w-0 rounded-xl border p-3 text-left '+(kind===key?'border-primary bg-primary/5':'bg-white')}>
        <span className="block text-xs text-muted-foreground">{ui(labels[key])}</span>
        <strong className="block break-words text-base tabular-nums">{values[key]}</strong>
      </button>)}</div>
    <section className="overflow-hidden rounded-xl border bg-white">
      <h3 className="border-b px-3 py-2 font-semibold">{ui(reportTypes[kind])}</h3>
      {kind==='deliveries'&&data.delivered_products?.length>0&&<div className="border-b p-3">
        <h4 className="text-sm font-medium">{ui('Quantities delivered by product')}</h4>
        <ul className="mt-1 space-y-1 text-sm">{data.delivered_products.map(product=><li key={product.id+'/'+product.unit} className="flex justify-between gap-2">
          <span>{product.name}</span><span className="tabular-nums">{formatQuantity(product.quantity)} {product.unit}</span>
        </li>)}</ul>
      </div>}
      {kind==='invoices'&&<p className="px-3 pt-2 text-xs text-muted-foreground">{ui('Current unpaid amounts on invoices issued in the selected period.')}</p>}
      {data.finance?.unverified_sales>0&&kind==='sales'&&<p className="px-3 pt-2 text-sm text-amber-800">{ui('{0} sales records need accounting review.',data.finance.unverified_sales)}</p>}
      <Records key={kind} data={data} kind={kind} customer={customer} names={names}/>
    </section>
    <section className="rounded-xl border bg-white p-3">
      <h3 className="font-semibold">{ui('Branches and points of sale')}</h3>
      <ul className="mt-1 divide-y">{data.branches.map(branch=><li key={branch.id} className="py-2 text-sm">
        {onSelect&&branch.id!==customer.id?<button type="button" className="min-h-11 font-medium text-primary underline" onClick={()=>onSelect(branch.id)}>{branch.name}</button>:<strong>{branch.name}</strong>}
        {branch.address&&<p className="text-xs text-muted-foreground">{branch.address}</p>}
        <ul className="mt-1 space-y-1">{branch.points.map(point=><li key={point.id} className="text-xs">
          <span className="font-medium">{point.name}</span>{point.address&&point.address!==branch.address&&' · '+point.address}
          {' · '}{point.staff.length?point.staff.join(', '):ui('No hôtesse assigned')}
        </li>)}</ul>
      </li>)}</ul>
    </section>
  </div>;
}

export default function CustomerActivityReport({customer,locationId,period,onSelect}) {
  useLocaleRender();
  const [savedPeriod,setPeriod]=useCustomerReportPeriod(customer);
  const selected=period||savedPeriod;
  const request=useQuery({queryKey:['customer-profile-activity',customer.id,locationId||'',selected.from,selected.to],
    queryFn:({signal})=>fetchActivity(customer.id,locationId,selected,signal),staleTime:15000});
  return <section aria-label={ui('Customer activity')} className="space-y-3">
    {!period&&<AccountingPeriodPicker {...selected} maxDate={businessDate()} allowOpen onChange={setPeriod}/>}
    {request.isError?<p role="alert" className="p-3 text-sm text-red-700">{uiMessage(request.error?.message||'Customer activity could not load.')} <button type="button" className="underline" onClick={()=>request.refetch()}>{ui('Retry')}</button></p>
      :request.data?.branches?<ProfileResults key={[customer.id,locationId,selected.from,selected.to].join('/')} customer={customer} data={request.data} onSelect={onSelect}/>
      :<p role="status" className="p-3 text-sm">{ui('Loading customer activity...')}</p>}
  </section>;
}
