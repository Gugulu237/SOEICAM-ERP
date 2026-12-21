'use client';
import React,{useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {invokeFieldOps,errorMessage} from '@/lib/field-ops';
import {ui,uiMessage} from '@/lib/i18n';
import {assignmentPeriods} from '@/lib/hotesse-assignments';
import {formatDate,formatDateTime} from '@/lib/formatters';

function reportingPoints({customers,locations}) {
  const byCustomer=new Map(), names=new Map(customers.map(row=>[row.id,row.business_name]));
  for(const location of locations){
    const rows=byCustomer.get(location.customer_id)||[];
    rows.push(location);
    byCustomer.set(location.customer_id,rows);
  }
  return customers.flatMap(customer=>{
    const outlets=byCustomer.get(customer.id)||[],parent=names.get(customer.parent_id);
    const label=parent?[parent,customer.business_name].join(' / '):customer.business_name;
    const point=(location,direct)=>({
      id:direct?'customer:'+customer.id:'outlet:'+location.id,
      customerId:customer.id,locationId:direct?null:location.id,
      label:direct?label:[label,location.name].join(' / '),
      localLabel:direct?ui('Customer account'):location.name,
      detail:[customer.customer_number,location?.neighbourhood||customer.neighbourhood,location?.town||customer.town].filter(Boolean).join(' · '),
      employeeIds:location?.assigned_hotesse_ids||[],version:location?.hotesse_assignment_version||null,periods:assignmentPeriods(location),
    });
    return [point(outlets.find(row=>row.customer_reporting_point),true),...outlets.filter(row=>!row.customer_reporting_point).map(row=>point(row,false))];
  });
}

function normalize(text){
  return String(text||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
}

function AssignmentEditor({customerId,employeeId,onSaved}) {
  const [roster,setRoster]=useState(null),[pointId,setPointId]=useState(''),[query,setQuery]=useState('');
  const [limit,setLimit]=useState(10),[reload,setReload]=useState(0),[saving,setSaving]=useState(false);
  const [error,setError]=useState(''),[notice,setNotice]=useState('');
  const pending=useRef(false),lastRequest=useRef(null);
  useEffect(()=>{
    let active=true;
    setRoster(null);setError('');setNotice('');
    invokeFieldOps({action:'outletRoster',...(customerId?{customerId}:{})}).then(({data})=>{
      if(data.error)throw Error(data.error);
      if(active)setRoster(data);
    }).catch(cause=>{if(active)setError(errorMessage(cause));});
    return ()=>{active=false;};
  },[customerId,reload]);
  const points=roster?reportingPoints(roster):[];
  const point=points.find(row=>row.id===pointId)||points[0];
  const employees=roster?.employees||[];
  const rows=employeeId?points.map(row=>({id:row.id,label:row.label,detail:row.detail,assigned:row.employeeIds.includes(employeeId),point:row,employeeId})):
    point?employees.map(row=>({id:row.id,label:row.full_name,detail:'',assigned:point.employeeIds.includes(row.id),point,employeeId:row.id,
      inactive:row.status!=='active'||!!row.employee_removed_at})).concat(point.employeeIds.filter(id=>!employees.some(e=>e.id===id)).map(id=>({
        id,label:ui('Unavailable employee'),detail:'',assigned:true,point,employeeId:id,inactive:true
      }))):[];
  const history=(employeeId?points:point?[point]:[]).flatMap(item=>item.periods.filter(period=>!employeeId||period.employee_id===employeeId).map(period=>({
    ...period,pointId:item.id,label:employeeId?item.label:employees.find(staff=>staff.id===period.employee_id)?.full_name||ui('Unavailable employee')
  }))).sort((a,b)=>(b.ended_at||b.started_at||b.verified_from||'').localeCompare(a.ended_at||a.started_at||a.verified_from||''));
  const ordered=rows.sort((a,b)=>a.label.localeCompare(b.label));
  const assigned=ordered.filter(row=>row.assigned);
  const eligible=ordered.filter(row=>!row.assigned&&!row.inactive&&normalize(row.label+' '+row.detail).includes(normalize(query.trim())));
  async function change(row){
    if(pending.current)return;
    pending.current=true;setSaving(true);setError('');setNotice('');
    const previous=row.point.employeeIds;
    const next=row.assigned?previous.filter(id=>id!==row.employeeId):[...previous,row.employeeId];
    const payload={action:row.point.locationId?'assignHotesse':'assignCustomerHotesse',customerId:row.point.customerId,
      ...(row.point.locationId?{locationId:row.point.locationId}:{}),employeeIds:next,expectedEmployeeIds:previous,expectedAssignmentVersion:row.point.version};
    const fingerprint=JSON.stringify(payload);
    if(lastRequest.current?.fingerprint!==fingerprint)lastRequest.current={fingerprint,key:crypto.randomUUID()};
    try{
      const {data}=await invokeFieldOps({...payload,requestKey:lastRequest.current.key});
      if(data.error)throw Error(data.error);
      const saved=data.location;
      setRoster(current=>({...current,locations:[...current.locations.filter(item=>item.id!==saved.id),saved]}));
      lastRequest.current=null;setNotice(ui('Assignments saved.'));onSaved?.();
    }catch(cause){setError(errorMessage(cause));}
    finally{pending.current=false;setSaving(false);}
  }
  function line(row) {
    return <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm">
      <div className="min-w-0 flex-1"><p className="break-words font-medium">{row.label}</p>{row.detail&&<p className="text-xs text-muted-foreground">{row.detail}</p>}</div>
      <Button type="button" size="sm" variant="outline" disabled={saving} aria-label={ui(row.assigned?'Remove assignment for {0}':'Assign {0}',row.label)} onClick={()=>change(row)}>{ui(row.assigned?'Remove':'Assign')}</Button>
    </li>;
  }
  return <div className="mt-3 space-y-3">
    {error&&<p role="alert" className="text-sm text-red-700">{uiMessage(error)} <button type="button" disabled={saving} className="underline" onClick={()=>setReload(n=>n+1)}>{ui('Reload list')}</button></p>}
    {notice&&<p role="status" className="text-sm text-emerald-700">{notice}</p>}
    {!roster&&!error&&<p role="status" className="text-sm">{ui('Loading customers and assignments...')}</p>}
    {roster&&<>
      {!!customerId&&points.length>1&&<label className="block text-sm">{ui('Customer point of sale')}
        <select className="mt-1 h-11 w-full rounded-md border bg-white px-2" value={point?.id||''} disabled={saving} onChange={e=>{setPointId(e.target.value);setQuery('');setLimit(10);setNotice('');setError('');}}>
          {points.map(item=><option key={item.id} value={item.id}>{item.localLabel}</option>)}
        </select></label>}
      <h3 className="text-sm font-semibold">{ui(employeeId?'Assigned points of sale':'Assigned Hotesse staff')}</h3>
      {assigned.length?<ul>{assigned.map(line)}</ul>:<p className="text-sm text-muted-foreground">{ui('No assignments yet.')}</p>}
      <label className="block text-sm font-medium">{ui(employeeId?'Find a customer or point of sale':'Find a Hotesse')}
        <Input type="search" className="mt-1" value={query} onChange={e=>{setQuery(e.target.value);setLimit(10);}}/>
      </label>
      {eligible.length?<ul>{eligible.slice(0,limit).map(line)}</ul>:<p className="text-sm text-muted-foreground">{ui('No matching assignments to add.')}</p>}
      {!!history.length&&<details className="rounded-md border p-3"><summary className="cursor-pointer text-sm font-medium">{ui('Assignment history')}</summary>
        <ul className="mt-2 divide-y">{history.map((period,index)=><li key={[period.pointId,period.employee_id,index].join(':')} className="py-2 text-sm">
          <strong>{period.label}</strong><p className="text-muted-foreground">
            {period.started_at?formatDateTime(period.started_at):period.verified_from?ui('Recorded by {0}',formatDate(period.verified_from)):ui('Start date unrecorded')}
            {' – '}{period.ended_at?formatDateTime(period.ended_at):ui('Current')}
          </p></li>)}</ul>
      </details>}
      {eligible.length>limit&&<Button type="button" variant="outline" size="sm" onClick={()=>setLimit(n=>n+20)}>{ui('Show more')}</Button>}
    </>}
  </div>;
}

export default function HotesseAssignments({customerId,employeeId,onSaved}) {
  const [open,setOpen]=useState(false);
  return <section className="rounded-xl border bg-white p-4">
    <button type="button" aria-expanded={open} className="flex min-h-11 w-full items-center justify-between gap-3 text-left font-semibold" onClick={()=>setOpen(v=>!v)}>
      {ui(employeeId?'Assign customers and points of sale':'Assign Hotesse staff')}<span aria-hidden="true" className="text-muted-foreground">{open?'−':'+'}</span>
    </button>
    {open&&<AssignmentEditor key={employeeId||customerId} customerId={customerId} employeeId={employeeId} onSaved={onSaved}/>}
  </section>;
}
