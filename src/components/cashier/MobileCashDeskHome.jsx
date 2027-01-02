import React from 'react';
import { ArrowLeft, ArrowRightLeft, Banknote, Wallet, Receipt, RefreshCw, ChevronRight, ChevronDown, MoreHorizontal } from 'lucide-react';
import { ui, uiMessage } from '@/lib/i18n';
import { formatXAF, formatDate } from '@/lib/formatters';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { businessDate } from '@/lib/business-date';
import {useMenuBack} from '@/hooks/useMenuBack';

import CashMovementList from './CashMovementList';

export default function MobileCashDeskHome({source,canOpenJournal,ready,canAct,canTransfer,date,onDate,loading,error,open,setTab,refresh,pendingDeposits,afterPrimaryActions,renderReceipt}) {
  const back=useMenuBack('/');
  const accounts=source.accounts||[],floats=accounts.filter(account=>account.account_type==='petty_cash');
  const balance=floats.reduce((sum,account)=>sum+Number(account.balance||0),0);
  const floatIds=new Set(floats.map(account=>account.id));
  const movements=(source.movements||[]).filter(row=>floatIds.has(row.treasury_account_id)).slice(0,6);
  return <div data-sleek-screen="cash-desk" className="space-y-4"><header className="flex items-center gap-3"><button type="button" aria-label={ui('Back')} onClick={back} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border bg-white"><ArrowLeft size={20}/></button><div className="min-w-0 flex-1"><h1 className="text-xl font-bold leading-tight">{ui('Cashier')}</h1><p className="mt-0.5 text-xs text-muted-foreground">{ui('Cash handovers and petty cash')} · {formatDate(date)}</p></div><details className="group relative shrink-0"><summary aria-label={ui('Cash desk tools')} className="flex h-11 w-11 cursor-pointer list-none items-center justify-center rounded-xl border bg-white [&::-webkit-details-marker]:hidden"><MoreHorizontal size={20}/></summary><div className="absolute right-0 top-14 z-40 w-64 space-y-3 rounded-xl border bg-white p-3 shadow-lg"><label className="block text-xs font-medium text-muted-foreground">{ui('Cash activity date')}<Input className="mt-1 w-full" type="date" max={businessDate()} value={date} onChange={event=>{if(event.target.value)onDate(event.target.value);}}/></label><Button className="min-h-11 w-full gap-2" variant="outline" disabled={loading} onClick={refresh}><RefreshCw size={17} className={loading?'animate-spin':''}/>{ui('Refresh cash desk')}</Button></div></details></header>
    {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{uiMessage(error)}</p>}{!ready&&<p role="status" className="text-sm text-muted-foreground">{ui('Loading cash accounts and customer balances...')}</p>}
    <div className="grid grid-cols-2 gap-2"><Button disabled={!canAct} onClick={()=>open('receive')} className="min-h-12 gap-2"><Banknote size={18}/>{ui('Receive cash')}</Button><Button disabled={!canAct} variant="outline" onClick={()=>open('petty')} className="min-h-12 gap-2"><Receipt size={18}/>{ui('Petty cash')}</Button></div>
    <div className="grid grid-cols-2 gap-2">
      <Button type="button" variant="outline" className="h-auto min-h-12 gap-2 whitespace-normal px-2" disabled={!canTransfer} onClick={()=>open('savings')}><ArrowRightLeft size={17}/>{ui('Record a transfer')}</Button>
      <button type="button" className="flex min-h-12 items-center justify-center gap-1 rounded-lg px-2 text-sm font-semibold text-primary" onClick={()=>setTab('accounts')}>{ui('Savings history')}<ChevronRight size={16} aria-hidden="true"/></button>
    </div>
    {afterPrimaryActions}
    <section>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">{ui('Receipts to confirm')}{ready&&pendingDeposits.length>0&&' · '+pendingDeposits.length}</h2>
        <button type="button" className="min-h-11 text-sm font-semibold text-primary" onClick={()=>setTab('handovers')}>{ui('Receipt history')}</button>
      </div>
      {ready&&!pendingDeposits.length?<p className="rounded-xl border bg-white p-3 text-sm text-slate-600">{ui('No deposits awaiting receipt.')}</p>:
        <div className="space-y-2">{pendingDeposits.slice(0,6).map(item=>{
          const disputed = item.blocked||item.document?.status==='disputed';
          return <details key={item.id} className="group rounded-xl border bg-white [&:has([data-cash-shortfall])]:border-l-4 [&:has([data-cash-shortfall])]:border-l-destructive">
            <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">
                <strong className="block break-words text-sm text-slate-900">{item.name}</strong>
                <span className="block break-words text-xs text-slate-600">{[item.reference,item.date&&formatDate(item.date)].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="max-w-[42%] text-right">
                <strong className="block break-words text-sm tabular-nums">{formatXAF(item.amount)}</strong>
                <span className={'block text-xs '+(disputed?'font-semibold text-red-700':'text-slate-600')}>{ui(disputed?'Disputed':'Awaiting confirmation')}</span>
              </span>
              <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-slate-600 group-open:rotate-180"/>
            </summary>
            <div className="border-t p-3">
              {renderReceipt&&['handover','daily'].includes(item.kind)?renderReceipt(item):<>
                <p className="flex flex-wrap justify-between gap-2 text-sm text-slate-700"><span>{ui(item.kind==='confirmed_receipt'?'Amount received (XAF)':'Remaining to receive')}</span><strong>{formatXAF(item.amount)}</strong></p>
                <Button disabled={!canAct||item.blocked} className="mt-2 min-h-11 w-full gap-2" onClick={()=>open(item.kind,item.document)}>{ui(item.kind==='confirmed_receipt'?'Post payment':'Confirm receipt')}<ChevronRight size={16}/></Button>
              </>}
            </div>
          </details>;
        })}</div>}
    </section>
    <section><div className="mb-2 flex items-center justify-between"><h2 className="text-sm font-semibold text-slate-900">{ui('Petty cash')}</h2><button type="button" onClick={()=>setTab('expenses')} className="min-h-11 text-xs font-semibold text-muted-foreground">{ui('View activity')}</button></div>
      <div className="flex items-center justify-between gap-3 rounded-xl border bg-white p-3"><div className="min-w-0"><p className="text-xs text-muted-foreground">{ui('Current balance')}</p><strong className="mt-1 block break-words text-xl tabular-nums">{ready?formatXAF(balance):'-'}</strong></div><Button variant="outline" className="min-h-12 shrink-0 gap-2 rounded-xl bg-card px-4" disabled={!canAct||!floats.length||accounts.length<2} onClick={()=>open('replenish')}><Wallet size={18}/>{ui('Top up')}</Button></div>
      {ready&&<div className="mt-2"><CashMovementList rows={movements} canOpenJournal={canOpenJournal}/></div>}
    </section>
    <details className="rounded-xl border bg-white p-3"><summary className="flex min-h-11 cursor-pointer items-center justify-between text-xs font-semibold">{ui('More cash desk tools')}<MoreHorizontal size={18}/></summary><nav aria-label={ui('Cash desk sections')} className="mt-3 grid grid-cols-2 gap-2">{[['activity','Cash account activity'],['payments','Approved payments'],['invoices','Customer invoices'],['cheques','Cheques & signatures']].map(([key,label])=><button key={key} type="button" onClick={()=>setTab(key)} className="flex min-h-12 items-center justify-between gap-2 rounded-xl border bg-white px-3 text-left text-xs font-semibold">{ui(label)}<ChevronRight size={16} className="shrink-0"/></button>)}</nav></details>
  </div>;
}
