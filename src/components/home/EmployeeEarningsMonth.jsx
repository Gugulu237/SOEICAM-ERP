import React,{useEffect,useState} from 'react';
import {businessDate} from '@/lib/business-date';
import {ui,uiMessage} from '@/lib/i18n';
import {errorMessage,invokeFieldOps} from '@/lib/field-ops';

export default function EmployeeEarningsMonth({data,children}){
  const current=(data?.date||businessDate()).slice(0,7),employeeId=data?.employee?.id,mode=data?.mode;
  const [selection,setSelection]=useState(null),[response,setResponse]=useState(null),[retry,setRetry]=useState(0);
  const identity=JSON.stringify([employeeId,mode,current]);
  const month=selection?.identity===identity?selection.month:current,key=identity+month;
  const previous=month!==current;
  useEffect(()=>{
    if(!previous||!employeeId||!mode||data?.isExample||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month>current)return;
    let live=true;
    setResponse(null);
    invokeFieldOps({action:'employeeDashboard',mode,employeeId,earningsMonth:month,earningsOnly:true}).then(({data:result})=>{
      if(result?.error||result?.employee?.id!==employeeId||result.earningsMonth!==month)throw Error(result?.error||'Could not verify earnings for this month.');
      if(live)setResponse({key,earnings:result.earnings});
    }).catch(error=>{if(live)setResponse({key,error:errorMessage(error)});});
    return ()=>{live=false;};
  },[current,data?.isExample,employeeId,key,mode,month,previous,retry]);
  if(!data?.earnings)return null;
  const result=previous?(response?.key===key?response:null):{earnings:data.earnings};
  return <section className="space-y-2">
    {!data.isExample&&<label className="flex flex-wrap items-center gap-2 text-sm font-semibold">{ui('Earnings month')}
      <input type="month" className="h-11 rounded-md border bg-white px-3" value={month} max={current} onChange={e=>{if(e.target.validity?.valid!==false&&e.target.value)setSelection({identity,month:e.target.value});}}/></label>}
    {result?.error?<p role="alert">{uiMessage(result.error)} <button className="underline" onClick={()=>setRetry(retry+1)}>{ui('Retry')}</button></p>
      :result?children(result.earnings,month):<p role="status" className="text-sm text-muted-foreground">{ui('Loading earnings...')}</p>}
  </section>;
}
