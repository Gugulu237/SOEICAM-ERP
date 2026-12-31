import React,{useEffect,useRef,useState} from 'react';
import {ui,uiMessage} from '@/lib/i18n';
import {formatAccountingXAF as money,formatDate} from '@/lib/formatters';
import {recurringExpenseRequest} from '@/lib/recurring-expense-client';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogFooter} from '@/components/ui/dialog';

export default function RentPaymentMatchDialog({onClose,onDone}){
  const [data,setData]=useState(null),[loadError,setLoadError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let active=true;
    setLoadError('');
    recurringExpenseRequest().then(result=>{if(active)setData(result);}).catch(e=>{if(active)setLoadError(e.message);});
    return ()=>{active=false;};
  },[attempt]);
  const [journalNumber,setJournal]=useState(''),[billIds,setBills]=useState([]);
  const [fee,setFee]=useState('0'),[feeAccountId,setFeeAccount]=useState('');
  const [preview,setPreview]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const flight=useRef(false);
  const eligible=(data?.rows||[]).filter(row=>row.bill_id && !row.pending_payment && Number(row.balance)>0 &&
    ['open','partially_paid','overdue'].includes(row.status) && (['6300','8100'].includes(row.account_number)||/\b(rent|loyer|loyers|location immobilière)\b/i.test(row.account_name)));
  const first=eligible.find(row=>billIds.includes(row.bill_id));
  const feeAccounts=(data?.accounts||[]).filter(a=>a.is_active!==false&&!a.payroll_managed&&a.id!==first?.account_id);
  const valid=journalNumber.trim() && billIds.length && Number.isFinite(Number(fee)) && Number(fee)>=0 && (!Number(fee)||feeAccountId);
  async function submit(event){
    event.preventDefault();
    if(flight.current||!valid)return;
    flight.current=true;setBusy(true);setError('');
    const input={journalNumber:journalNumber.trim(),billIds,feeAmount:Number(fee),feeAccountId:Number(fee)?feeAccountId:''};
    try{
      if(preview){
        await recurringExpenseRequest({...input,action:'matchRentPayment',reviewToken:preview.reviewToken});
        onDone();
      } else {
        setPreview(await recurringExpenseRequest({...input,action:'previewRentMatch'}));
      }
    }catch(e){setError(e.message);setPreview(null);}
    finally{setBusy(false);flight.current=false;}
  }
  return <Dialog open onOpenChange={value=>{if(!value&&!flight.current)onClose();}}><DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
    <DialogHeader><DialogTitle>{ui('Match a recorded rent payment')}</DialogTitle></DialogHeader>
    <form onSubmit={submit} className="space-y-4">
      {!data?(loadError?<div><p role="alert" className="text-sm text-destructive">{uiMessage(loadError)}</p><Button type="button" variant="outline" onClick={()=>setAttempt(n=>n+1)}>{ui('Refresh')}</Button></div>:<p role="status">{ui('Loading...')}</p>):preview?<section aria-live="polite" className="rounded-lg border p-3 text-sm">
        <strong>{preview.supplierName}</strong><p>{preview.journalNumber} · {formatDate(preview.paymentDate)}</p>
        <p>{preview.serviceMonths.join(', ')} · {money(preview.amount)}</p>
        <p>{ui('Transfer fees')} · {money(preview.feeAmount)}</p>
        <p className="mt-2 font-semibold">{ui('Previously paid')} · {money(preview.total)}</p>
      </section>:<fieldset className="space-y-3" disabled={busy}>
        <p className="text-sm text-muted-foreground">{ui('Select the unpaid rent bills covered by the original cash or bank journal. The match keeps the original payment date and cash movement.')}</p>
        <label className="block text-sm">{ui('Original journal number')}<Input value={journalNumber} required maxLength={100} onChange={e=>setJournal(e.target.value)}/></label>
        <fieldset><legend className="text-sm font-medium">{ui('Rent months paid')}</legend>
          {!eligible.length&&<p className="mt-2 text-sm">{ui('Accrue the landlord’s rent bills for the months paid, then open this form again.')}</p>}
          {eligible.map(row=><label key={row.bill_id} className="flex min-h-11 items-center gap-2 border-b py-2 text-sm">
            <input type="checkbox" checked={billIds.includes(row.bill_id)} disabled={!!first&&(row.supplier_id!==first.supplier_id||row.account_id!==first.account_id)}
              onChange={e=>setBills(e.target.checked?[...billIds,row.bill_id]:billIds.filter(id=>id!==row.bill_id))}/>
            <span>{row.supplier_name} · {row.period}</span><strong className="ml-auto">{money(row.balance)}</strong>
          </label>)}
        </fieldset>
        <label className="block text-sm">{ui('Transfer fees')}<Input value={fee} type="number" min="0" step="0.01" required onChange={e=>setFee(e.target.value)}/></label>
        {Number(fee)>0&&<label className="block text-sm">{ui('Transfer fee expense account')}<select className="mt-1 block h-11 w-full rounded border" value={feeAccountId} required onChange={e=>setFeeAccount(e.target.value)}>
          <option value="">{ui('Choose...')}</option>{feeAccounts.map(a=><option key={a.id} value={a.id}>{a.account_number} · {a.name}</option>)}
        </select></label>}
      </fieldset>}
      {error&&<p role="alert" className="text-sm text-destructive">{uiMessage(error)}</p>}
      <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={()=>preview?setPreview(null):onClose()}>{ui(preview?'Back':'Cancel')}</Button>
        <Button type="submit" disabled={busy||!valid}>{ui(preview?'Confirm rent match':'Review match')}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>;
}
