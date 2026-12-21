import React,{useState} from 'react';
import dynamic from 'next/dynamic';
import {ui,uiMessage} from '@/lib/i18n';
import {useSearchParams} from '@/lib/router';
import {Input} from '@/components/ui/input';
import useCustomerDirectoryIndex from './useCustomerDirectoryIndex';

const CustomerActivityReport=dynamic(()=>import('./CustomerActivityReport'));

function pointName(point) {
  return [...new Set([point.parent_name,point.customer.business_name,point.name].filter(Boolean))].join(' / ');
}

export default function HotesseCustomerDirectory({session}) {
  const [params,setParams]=useSearchParams(),[search,setSearch]=useState('');
  const query=useCustomerDirectoryIndex(session);
  if(query.isLoading)return <p role="status">{ui('Loading customers...')}</p>;
  if(query.isError)return <p role="alert">{uiMessage(query.error.message)} <button className="underline" onClick={()=>query.refetch()}>{ui('Retry')}</button></p>;
  const points=query.data?.points||[];
  const point=points.find(row=>row.id===params.get('point') && row.customer.id===params.get('customer'));
  function open(row) {
    const next=new URLSearchParams(params);
    if(row){next.set('customer',row.customer.id);next.set('point',row.id);}
    else{next.delete('customer');next.delete('point');}
    setParams(next);
  }
  if(point)return <div className="space-y-4"><button className="min-h-11 text-primary underline" onClick={()=>open(null)}>{ui('Back to assigned points of sale')}</button>
    <h1 className="text-xl font-semibold">{pointName(point)}</h1>
    <CustomerActivityReport customer={point.customer} locationId={point.id}/>
  </div>;
  const visible=points.filter(row=>[pointName(row),row.address,row.neighbourhood,row.town,row.customer.address].filter(Boolean).join(' ').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  return <div className="mx-auto max-w-3xl space-y-4"><h1 className="text-xl font-semibold">{ui('Assigned points of sale')}</h1>
    <Input type="search" aria-label={ui('Find a customer')} placeholder={ui('Search customer, branch or location')} value={search} onChange={event=>setSearch(event.target.value)}/>
    {visible.length ? <ul className="divide-y rounded-xl border bg-white">{visible.map(row=><li key={row.id}><button className="min-h-12 w-full p-3 text-left" onClick={()=>open(row)}>{pointName(row)}</button></li>)}</ul> : <p>{ui('No customers match these filters.')}</p>}
  </div>;
}
