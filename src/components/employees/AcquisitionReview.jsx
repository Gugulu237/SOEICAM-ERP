import React,{useRef,useState} from 'react';
import {ui,uiMessage} from '@/lib/i18n';
import {invokeFieldOps,errorMessage} from '@/lib/field-ops';
import {businessDate} from '@/lib/business-date';
import {Button} from '@/components/ui/button';

export default function AcquisitionReview({customers,employees,onSaved}){
  const [selected,setSelected]=useState(''),[agent,setAgent]=useState(''),[date,setDate]=useState(businessDate);
  const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const request=useRef(null),lock=useRef(false);
  const customer=customers.find(row=>row.id===selected);
  function selectCustomer(id){
    setSelected(id);setAgent(customers.find(row=>row.id===id)?.owner_id||'');setReason('');setError('');
  }
  async function save(event){
    event.preventDefault();
    if(lock.current||!customer)return;
    const values={action:'reviewCustomerAcquisition',customerId:customer.id,expectedOwnerId:customer.owner_id,expectedReviewId:customer.review_id,
      employeeId:agent,effectiveDate:date,reason:reason.trim()};
    const key=JSON.stringify(values);
    if(request.current?.key!==key)request.current={key,id:crypto.randomUUID()};
    lock.current=true;setBusy(true);setError('');
    try{
      const {data}=await invokeFieldOps({...values,requestKey:request.current.id});
      if(data?.error||data?.review?.employee_id!==agent||data.review.customer_id!==customer.id)throw Error(data?.error||'Could not confirm the acquisition review.');
      request.current=null;onSaved();
    }catch(failure){setError(errorMessage(failure));}
    finally{lock.current=false;setBusy(false);}
  }
  const input="mt-1 h-11 w-full rounded-md border bg-white px-3";
  return <details className="rounded-xl border bg-white p-4"><summary className="cursor-pointer font-semibold">{ui('Review or correct Acquired by')}</summary>
    <form onSubmit={save} className="mt-3 space-y-3"><fieldset disabled={busy} className="grid gap-3 text-sm sm:grid-cols-2">
      <label>{ui('Customer')}<select value={selected} className={input} required onChange={e=>selectCustomer(e.target.value)}><option value="">{ui('Choose a customer')}</option>
        {customers.map(c=><option key={c.id} value={c.id}>{c.business_name}</option>)}</select></label>
      {customer&&<><label>{ui('Acquired by')}<select value={agent} className={input} onChange={e=>setAgent(e.target.value)}><option value="">{ui('Unassigned')}</option>
        {employees.map(person=><option key={person.id} value={person.id}>{person.full_name}</option>)}</select></label>
        <label>{ui('Effective date')}<input className={input} type="date" required max={businessDate()} min={customer.reviews.at(-1)?.effective_date} value={date} onChange={e=>setDate(e.target.value)}/></label>
        <label>{ui('Customer attribution reason / reference')}<input className={input} required minLength={3} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label></>}
    </fieldset>
    {customer&&<><p className="text-xs text-muted-foreground">{ui('Currently credited to {0}',customer.owner_name||employees.find(row=>row.id===customer.owner_id)?.full_name||ui('Unassigned'))}</p>
      <Button type="submit" disabled={busy||reason.trim().length<3||!date}>{ui('Save acquisition review')}</Button>
      {customer.reviews.length>0&&<ul className="mt-2 space-y-2 text-xs">{customer.reviews.map(row=><li key={row.reviewed_at}>{row.effective_date} · {row.previous_employee_name||row.previous_employee_id||ui('Unassigned')} → {row.employee_name||row.employee_id||ui('Unassigned')} · {row.reason} · {row.reviewed_by_name}{row.finalized_periods?.length>0&&<span className="block">{ui('Finalized payroll')}: {row.finalized_periods.map(item=>item.period).join(', ')}</span>}</li>)}</ul>}</>}
    {error&&<p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}</form></details>;
}
