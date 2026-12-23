import React,{useEffect,useState} from 'react';
import {erp} from '@/api/erpClient';
import {readAll} from '@/lib/field-pos';
import {errorMessage} from '@/lib/field-ops';
import {ui,uiMessage} from '@/lib/i18n';
import DataTable from '@/components/shared/DataTable';

export default function CustomerFormHistory({customerId,kind,columns}) {
  const [rows,setRows]=useState(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  const invoices=kind==='invoices';
  useEffect(()=>{
    let active=true;
    setRows(null);setError('');
    const data=invoices
      ? readAll(erp.entities.Invoice,{customer_id:customerId},'-invoice_date')
      : readAll(erp.entities.Payment,{party_id:customerId,payment_type:'customer_payment'},'-payment_date');
    data.then(records=>{if(active)setRows(records);})
      .catch(cause=>{if(active)setError(errorMessage(cause));});
    return ()=>{active=false;};
  },[customerId,invoices,attempt]);
  if(error)return <p role="alert" className="rounded-xl border p-4 text-sm">{uiMessage(error)} <button className="underline" onClick={()=>setAttempt(n=>n+1)}>{ui('Retry')}</button></p>;
  if(!rows)return <p role="status" className="p-4 text-sm text-muted-foreground">{ui('Loading...')}</p>;
  return <DataTable columns={columns} data={rows} searchFields={[invoices?'invoice_number':'payment_number']}/>;
}
