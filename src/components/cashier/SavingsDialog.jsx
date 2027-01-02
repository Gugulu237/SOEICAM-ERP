import React, {useRef, useState} from 'react';
import {Paperclip} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {businessDate} from '@/lib/business-date';
import {errorMessage, invokeFieldOps, uploadReceipt} from '@/lib/field-ops';
import {ui, uiMessage} from '@/lib/i18n';
import {useCurrentUser} from '@/hooks/useCurrentUser';

const receiptTypes = ['image/jpeg','image/png','image/webp','application/pdf'];
const control = 'mt-1 min-h-12 w-full min-w-0 rounded-lg border bg-white px-3 text-base';

function preferredAccount(accounts,type) {
  const preferred=accounts.filter(account=>account.account_type===type);
  if(preferred.length===1)return preferred[0].id;
  return accounts.length===1?accounts[0].id:'';
}

export default function SavingsDialog({kind, accounts, activityDate, requestKey, onClose, onDone}) {
  const {user,employee}=useCurrentUser();
  const pendingKey=user?.id?'soeicam:cash-movement:'+user.id+':'+(employee?.id||''):'';
  const [restored]=useState(()=>{
    try{return pendingKey?JSON.parse(sessionStorage.getItem(pendingKey)):null;}catch{return null;}
  });
  const capital=(restored?.kind||kind)==='capital';
  const [fromId,setFromId]=useState(()=>restored?.accountId||(capital?'':preferredAccount(accounts,'cash')));
  const destinations=accounts.filter(account=>account.id!==fromId);
  const [toId,setToId]=useState(()=>restored?.toAccountId||preferredAccount(destinations,'bank'));
  const [amount,setAmount]=useState(restored?.amount??''), [date,setDate]=useState(restored?.date||activityDate);
  const [description,setDescription]=useState(restored?.description||''), [file,setFile]=useState(null);
  const [reference,setReference]=useState(restored?.reference||'');
  const [error,setError]=useState(''), [phase,setPhase]=useState('');
  const busy=useRef(false), uploaded=useRef(restored?.receiptFileUri||''), submitted=useRef(restored);
  const [recovery,setRecovery]=useState(!!restored);
  const source=accounts.find(account=>account.id===fromId);
  const destination=destinations.find(account=>account.id===toId);
  const value=Number(amount);
  const valid=(capital||source)&&destination&&date&&date<=businessDate()&&Number.isFinite(value)&&value>0&&Number.isSafeInteger(Math.round(value*100))&&Math.round(value*100)/100===value&&(file||uploaded.current);
  const locked=!!phase||!!submitted.current;
  function remember(payload){
    submitted.current=payload;
    try{
      if(pendingKey){
        if(payload)sessionStorage.setItem(pendingKey,JSON.stringify(payload));
        else sessionStorage.removeItem(pendingKey);
      }
    }catch{/* Keep the retry in the open dialog if browser storage is unavailable. */}
  }
  function close() {
    if(busy.current)return;
    if(submitted.current){
      try{if(!pendingKey||!sessionStorage.getItem(pendingKey))return;}catch{return;}
    }
    onClose();
  }

  function chooseFile(event) {
    const chosen=event.target.files?.[0];
    uploaded.current='';setFile(null);setError('');
    if(!chosen)return;
    if(!receiptTypes.includes(chosen.type)||!chosen.size||chosen.size>20*1024*1024){
      setError('Choose a JPEG, PNG, WebP or PDF receipt up to 20 MB.');event.target.value='';return;
    }
    setFile(chosen);
  }

  async function post(event) {
    event.preventDefault();
    if(busy.current||(!valid&&!submitted.current))return;
    busy.current=true;setError('');
    try {
      if(!submitted.current){
        if(!uploaded.current){setPhase('Uploading receipt…');uploaded.current=await uploadReceipt(file,'treasury_receipt');}
        remember({action:'cashierSavings',kind:capital?'capital':'transfer',...(!capital&&{accountId:fromId}),
          toAccountId:toId,amount:value,date,description:description.trim(),reference:reference.trim(),receiptFileUri:uploaded.current,requestKey});
      }
      setPhase('Posting…');
      const {data}=await invokeFieldOps(submitted.current);
      remember(null);
      onDone(data.transaction);
    } catch(e) {
      if(e.status>=400&&e.status<500){remember(null);setRecovery(false);}
      else if(submitted.current)setRecovery(true);
      setError(errorMessage(e));
    } finally {
      busy.current=false;setPhase('');
    }
  }

  return <Dialog open onOpenChange={open=>{if(!open)close();}}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto bg-white sm:max-w-lg">
      <DialogHeader><DialogTitle>{ui(capital?'Deposit share capital':'Transfer between accounts')}</DialogTitle></DialogHeader>
      <form className="space-y-4" onSubmit={post}>
        <fieldset disabled={locked} className="min-w-0 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {!capital&&<label className="text-sm font-medium">{ui('From account')}
              <select className={control} value={fromId} required onChange={e=>{
                const next=e.target.value;setFromId(next);
                if(next===toId)setToId('');
              }}><option value="">{ui('Select an account')}</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
            </label>}
            <label className={'text-sm font-medium '+(capital?'sm:col-span-2':'')}>{ui('Destination account')}
              <select className={control} value={toId} required onChange={e=>setToId(e.target.value)}>
                <option value="">{ui('Select an account')}</option>{destinations.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="min-w-0 text-sm font-medium">{ui('Amount (FCFA)')}
              <Input aria-label={ui('Amount (FCFA)')} className="mt-1 h-12 text-xl font-semibold tabular-nums" type="number" inputMode="decimal" min="0.01" step="0.01" required value={amount} onChange={e=>setAmount(e.target.value)}/>
            </label>
            <label className="text-sm font-medium">{ui('Transaction date')}
              <Input className="mt-1 h-12" type="date" required max={businessDate()} value={date} onChange={e=>setDate(e.target.value)}/>
            </label>
          </div>
          <label className="relative flex min-h-12 cursor-pointer items-center gap-3 overflow-hidden rounded-xl border border-dashed border-slate-400 bg-white p-3 focus-within:ring-2 focus-within:ring-primary">
            <Paperclip size={21} aria-hidden="true" className="shrink-0 text-primary"/>
            <span className="min-w-0"><strong className="block break-words text-sm">{ui('Deposit or transfer receipt')}</strong>
              <span className="block break-all text-xs text-muted-foreground">{file?file.name:ui(uploaded.current?'Receipt attached':'Attach a photo or PDF • 20 MB maximum')}</span>
            </span>
            <input aria-label={ui('Deposit or transfer receipt')} type="file" className="absolute inset-0 cursor-pointer opacity-0" accept={receiptTypes.join(',')} onChange={chooseFile} required={!uploaded.current}/>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">{ui('Receipt reference (optional)')}
              <Input aria-label={ui('Receipt reference (optional)')} className="mt-1 h-12" maxLength={200} value={reference} onChange={e=>setReference(e.target.value)}/>
            </label>
            <label className="text-sm font-medium">{ui('Memo (optional)')}
              <Input aria-label={ui('Memo (optional)')} className="mt-1 h-12" maxLength={500} value={description} onChange={e=>setDescription(e.target.value)}/>
            </label>
          </div>
        </fieldset>
        {error&&<p role="alert" className="text-sm text-destructive">{uiMessage(error)}</p>}
        {recovery&&<p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">{ui('The last posting is awaiting confirmation. Retry the saved transaction to check its journal entry.')}</p>}
        <DialogFooter className="gap-2"><Button type="button" variant="outline" disabled={!!phase} onClick={close}>{ui(recovery?'Close':'Cancel')}</Button>
          <Button type="submit" className="min-h-12" disabled={!!phase||(!valid&&!submitted.current)}>{ui(phase||(recovery?'Retry saved transaction':capital?'Record capital deposit':'Record transfer'))}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
