import React from 'react';
import {ArrowRightLeft, Landmark} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {formatAccountingXAF,formatDate} from '@/lib/formatters';
import {ui} from '@/lib/i18n';
import SavingsReceiptButton from './SavingsReceiptButton';

export default function SavingsPanel({accounts,records,date,canAct,ready,open}) {
  return <section className="space-y-4 rounded-xl border bg-white p-4 sm:p-5">
    <div className="grid gap-2 sm:grid-cols-2">
      <Button className="min-h-12 gap-2" disabled={!canAct||accounts.length<2} onClick={()=>open('savings')}><ArrowRightLeft size={18}/>{ui('Transfer between accounts')}</Button>
      <Button className="min-h-12 gap-2" variant="outline" disabled={!canAct||!accounts.length} onClick={()=>open('capital')}><Landmark size={18}/>{ui('Deposit share capital')}</Button>
    </div>
    {ready&&accounts.length<2&&<p className="text-sm text-muted-foreground">{ui('Transfers require two active treasury accounts with separate ledger accounts.')}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
      <h3 className="font-semibold">{ui('Transfers and capital deposits')}</h3>
      <span className="text-sm text-muted-foreground">{formatDate(date)}</span>
    </div>
    {records.length?<ul className="divide-y">{records.map(row=>{
      const capital=row.source==='capital_injection';
      const from=capital?ui('3100 Share Capital'):row.treasury_account_name;
      const to=capital?row.treasury_account_name:row.counterparty_account_name;
      return <li key={row.id} className="py-3">
        <div className="flex items-start justify-between gap-3"><div className="min-w-0">
          <p className="break-words text-sm font-semibold">{capital?ui('Capital deposit'):ui('Account transfer')}</p>
          <p className="mt-1 break-words text-sm">{[from,to].filter(Boolean).join(' → ')}</p>
        </div><strong className="shrink-0 text-sm tabular-nums">{formatAccountingXAF(row.amount)}</strong></div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 text-xs text-muted-foreground">
          <span>{[...new Set([row.transaction_number,row.reference,row.journal_number].filter(Boolean))].join(' · ')}</span>
          <SavingsReceiptButton fileUri={row.receipt_url}/>
        </div>
      </li>;
    })}</ul>:ready&&<p className="py-2 text-sm text-muted-foreground">{ui('No transfers or capital deposits on this date.')}</p>}
  </section>;
}
