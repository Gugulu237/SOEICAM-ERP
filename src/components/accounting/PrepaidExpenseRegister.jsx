import React,{useRef,useState} from 'react';
import {ui,uiMessage} from '@/lib/i18n';
import {formatAccountingXAF,formatDate} from '@/lib/formatters';
import {recurringExpenseRequest} from '@/lib/recurring-expense-client';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogFooter} from '@/components/ui/dialog';

const displayDate=date=>date?formatDate(date+'T12:00:00'):'';
const journalUrl=id=>'/accounting/journals/'+encodeURIComponent(id);

export function PrepaidRecognitionDialog({row,onClose,onDone}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const running=useRef(false),key=useRef(crypto.randomUUID());
  async function submit(event) {
    event.preventDefault();
    if(running.current)return;
    running.current=true;setBusy(true);setError('');
    try {
      await recurringExpenseRequest({action:'recognizePrepaid',billId:row.bill_id,accountId:row.account_id,period:row.period,token:row.token,requestKey:key.current});
      onDone();
    } catch(e) { setError(e.message); }
    finally { running.current=false;setBusy(false); }
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!running.current)onClose();}}><DialogContent className="max-w-md">
    <DialogHeader><DialogTitle>{ui('Recognize monthly expense')}</DialogTitle></DialogHeader>
    <form onSubmit={submit} className="space-y-4"><p className="font-medium">{row.account_name} · {row.period}</p>
      <p className="text-sm">{ui('On {0}, transfer {1} from the prepaid asset to this expense. The supplier has already been paid.',
        displayDate(row.bill_date),formatAccountingXAF(row.amount))}</p>
      {error&&<p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}
      <DialogFooter className="gap-2"><Button type="button" variant="outline" disabled={busy} onClick={onClose}>{ui('Cancel')}</Button>
        <Button type="submit" disabled={busy}>{ui(busy?'Saving...':'Confirm recognition')}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>;
}

export default function PrepaidExpenseRegister({rows=[],canManage,onRefresh}) {
  const [selected,setSelected]=useState(null);
  if (!rows.length) return null;
  const contracts=new Map();
  for(const row of rows){
    const entries=contracts.get(row.bill_id)||[];
    entries.push(row);contracts.set(row.bill_id,entries);
  }
  return <section className="space-y-3" aria-label={ui('Prepaid expenses')}>
    <h2 className="font-semibold">{ui('Prepaid expenses')}</h2>
    {[...contracts].map(([billId,entries])=>{
      const [first]=entries,periods=[...entries].sort((a,b)=>a.period.localeCompare(b.period));
      return <article key={billId} className="min-w-0 space-y-3 rounded-xl border bg-white p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="break-words font-semibold">{first.account_name}</h3><span className="text-xs text-muted-foreground">{first.supplier_name}</span></div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-xs text-muted-foreground">{ui('Total paid upfront')}</dt><dd className="font-semibold tabular-nums">{formatAccountingXAF(first.prepaid_total)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">{ui('Remaining prepaid balance')}</dt><dd className="font-semibold tabular-nums">{formatAccountingXAF(first.prepaid_remaining)}</dd></div>
        </dl>
        <p className="text-xs text-muted-foreground">{ui('Paid')} {displayDate(first.prepaid_payment_date)} · {first.prepaid_reference}{first.prepaid_payment_journal_id&&<> · <a className="underline" href={journalUrl(first.prepaid_payment_journal_id)}>{ui('Payment journal')}</a></>}</p>
        <details><summary className="min-h-10 cursor-pointer py-2 text-sm font-medium">{ui('Monthly expense schedule')}</summary>
          <ul className="divide-y">{periods.map(row=><li key={billId+'/'+row.period} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <div className="min-w-0"><span>{displayDate(row.bill_date)}</span> · <strong>{formatAccountingXAF(row.amount)}</strong>
              <div className="mt-1 text-xs text-muted-foreground">{ui(row.status==='prepaid_recognized'?'Expense recognized':row.status==='prepaid_future'?'Future coverage':'Ready to recognize')}</div>
            </div>
            {row.status==='prepaid_recognized'&&row.recognition_journal_id&&<a className="py-2 text-xs font-medium underline" href={journalUrl(row.recognition_journal_id)}>{ui('Expense journal')}</a>}
            {canManage&&row.status==='prepaid_pending'&&<Button type="button" size="sm" variant="outline" onClick={()=>setSelected(row)}>{ui('Recognize month')}</Button>}
          </li>)}</ul>
        </details>
      </article>;
    })}
    {selected&&<PrepaidRecognitionDialog row={selected} onClose={()=>setSelected(null)} onDone={()=>{setSelected(null);onRefresh();}}/>}
  </section>;
}
