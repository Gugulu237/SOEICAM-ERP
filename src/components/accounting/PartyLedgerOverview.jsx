import React from 'react';
import {ui} from '@/lib/i18n';
import {formatAccountingXAF,formatDate} from '@/lib/formatters';
import {ChevronRight} from 'lucide-react';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import AccountingPeriodPicker from './AccountingPeriodPicker';
import FinancePeriodControls from './FinancePeriodControls';

export default function PartyLedgerOverview({customer=false, statement, period, valid, onChange, onValidityChange, register, filter, onSelect, dueAsOf}) {
  const phone = usePhoneLayout();
  const dateBasis = ui(statement ? 'Transaction date' : customer ? 'Invoice date' : 'Bill date');
  return <>
    <FinancePeriodControls phone={phone} title={dateBasis} period={period} valid={valid} className="mb-4">
      {!phone&&<p className="mb-1 text-sm font-medium">{dateBasis}</p>}
      <AccountingPeriodPicker {...period} onChange={onChange} onValidityChange={onValidityChange} allowOpen/>
    </FinancePeriodControls>
    {!statement&&<section className="mb-4" aria-label={ui('Balance filter')}>
      <p className="mb-2 text-xs text-slate-600">{ui(customer?'Current balances for invoices dated in the selected period.':'Current balances for bills dated in the selected period.')}</p>
      <div className="rounded-xl border bg-white">
        <div className="grid divide-y min-[400px]:grid-cols-2 min-[400px]:divide-x min-[400px]:divide-y-0">
          {[
            {key:'open',label:ui('Total Outstanding'),value:register.outstandingAmount,detail:ui(customer?'{0} open invoices':'{0} open bills',register.open.length)},
            {key:'overdue',label:ui('Of which overdue'),value:register.overdueAmount,detail:ui(customer?'{0} of {1} open invoices':'{0} of {1} open bills',register.overdue.length,register.open.length)}
          ].map(({key,label,value,detail})=><button key={key} type="button" disabled={!valid} aria-pressed={filter===key} onClick={()=>onSelect(key)}
            className="flex min-h-12 min-w-0 items-center justify-between gap-2 px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary aria-pressed:shadow-[inset_3px_0_hsl(var(--primary))]">
            <span className="min-w-0"><span className="block text-sm font-medium">{label}</span>
              <strong className={'block break-words text-lg leading-tight tabular-nums '+(key==='overdue'&&value>0?'text-red-800':'text-foreground')}>{formatAccountingXAF(value)}</strong>
              <span className="block text-xs text-muted-foreground">{detail}</span>
            </span><ChevronRight size={16} aria-hidden="true" className="shrink-0 text-primary"/>
          </button>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3 border-t px-3">
          <span className="my-1 text-xs text-muted-foreground">{ui('Due dates checked against {0}',formatDate(dueAsOf))}</span>
          <button type="button" disabled={!valid} aria-pressed={filter==='all'} onClick={()=>onSelect('all')} className="min-h-11 text-sm font-semibold text-primary">
            {ui(customer?'All invoices ({0})':'All bills ({0})',register.all.length)}
          </button>
        </div>
      </div>
    </section>}
  </>;
}
