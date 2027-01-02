import React, {useState} from 'react';
import {erp} from '@/api/erpClient';
import {ui,uiMessage} from '@/lib/i18n';
import {formatAccountingXAF,formatDate} from '@/lib/formatters';
import {Button} from '@/components/ui/button';

// Source types here have no individual document page. Read the recorded ID
// through the same permission-checked entity API used by their registers.
const fieldsByType = {
  Payment: [
    ['Payment number','payment_number'],['Payment reference','reference'],['Customer / supplier','party_name'],
    ['Payment date','payment_date',formatDate],['Amount','amount',formatAccountingXAF],
    ['Invoices','invoice_numbers'],['Memo','notes'],
  ],
  TreasuryTransaction: [
    ['Transaction number','transaction_number'],['Reference','reference'],['Source document','source_document_number'],
    ['Date','transaction_date',formatDate],['Amount','amount',formatAccountingXAF],['Account','treasury_account_name'],
    ['Payee','payee'],['Memo','description'],
  ],
  Bill: [
    ['Bill number','bill_number'],['Supplier','supplier_name'],['Purchase order','po_number'],
    ['Bill date','bill_date',formatDate],['Due date','due_date',formatDate],['Total','total',formatAccountingXAF],['Memo','notes'],
  ],
};

export default function JournalSourceRecord({type,id}) {
  const [record,setRecord]=useState(null),[loading,setLoading]=useState(false),[error,setError]=useState('');
  if(!id || !Object.hasOwn(fieldsByType,type))return null;
  async function open(){
    if(loading)return;
    setLoading(true);setError('');
    try {
      const source=await erp.entities[type].get(id);
      if(!source || source.id!==id)throw Error('Source record unavailable');
      setRecord(source);
    }catch(cause){setError(cause.status===403?'Access to this source record is restricted.':'Source record unavailable');}
    finally{setLoading(false);}
  }
  if(!record)return <div>
    <Button type="button" variant="outline" disabled={loading} onClick={open}>{ui(loading?'Loading...':error?'Retry':'View supporting record')}</Button>
    {error&&<p className="mt-1 text-sm text-destructive" role="alert">{uiMessage(error)}</p>}
  </div>;
  return <div className="space-y-2 rounded-lg border p-3">
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-sm font-semibold">{ui('Supporting record')}</h3>
      <button type="button" className="min-h-11 text-sm font-medium text-primary underline" onClick={()=>setRecord(null)}>{ui('Hide details')}</button>
    </div>
    <dl className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
      {fieldsByType[type].filter(([,field])=>record[field]!=null&&record[field]!=='').map(([label,field,format])=><div key={field} className="min-w-0">
        <dt className="text-xs text-muted-foreground">{ui(label)}</dt>
        <dd className="break-words text-sm">{format?format(record[field]):record[field]}</dd>
      </div>)}
    </dl>
  </div>;
}
