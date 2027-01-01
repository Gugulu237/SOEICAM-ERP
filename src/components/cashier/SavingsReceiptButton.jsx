import React, {useState} from 'react';
import {Paperclip} from 'lucide-react';
import {receiptUrl, errorMessage} from '@/lib/field-ops';
import {ui, uiMessage} from '@/lib/i18n';

export default function SavingsReceiptButton({fileUri}) {
  const [busy,setBusy]=useState(false), [error,setError]=useState('');
  if(!fileUri)return null;
  async function view() {
    if(busy)return;
    // Reserve the tab during the tap. On devices which block popups use this tab instead.
    const tab=window.open('about:blank','_blank');
    if(tab)tab.opener=null;
    setBusy(true);setError('');
    try {
      const url=await receiptUrl(fileUri);
      if(!url)throw Error('The receipt could not be opened');
      if(tab&&!tab.closed)tab.location.replace(url);
      else window.location.assign(url);
    } catch(e) {
      tab?.close();setError(errorMessage(e));
    } finally {setBusy(false);}
  }
  return <span className="inline-flex flex-col items-start">
    <button type="button" className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-primary underline" onClick={view} disabled={busy}>
      <Paperclip size={14} aria-hidden="true"/>{ui(busy?'Loading…':'View deposit receipt')}
    </button>
    {error&&<span role="alert" className="text-xs text-destructive">{uiMessage(error)}</span>}
  </span>;
}
