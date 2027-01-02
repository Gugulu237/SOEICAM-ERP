import React from 'react';
import {ChevronDown} from 'lucide-react';
import {ui} from '@/lib/i18n';
import {formatAccountingXAF,formatDate} from '@/lib/formatters';
import {treasuryDirection} from '@/lib/operational-workbooks';
import {Link} from '@/lib/router';

const sourceLabels = {
  cash_handover:'Cash handover', cash_sale:'Cash sale', sale_correction:'Sale correction', customer_receipt:'Customer payment',
  supplier_payment:'Supplier payment', payroll:'Payroll', petty_cash:'Petty cash expense',
  request:'Expense payment', daily_savings:'Account transfer', cash_transfer:'Account transfer',
  petty_cash_replenishment:'Petty cash top-up', capital_injection:'Capital deposit',
  asset_acquisition:'Asset purchase', asset_disposal:'Asset disposal', asset_replacement:'Asset replacement',
};
const movementLabels = {receipt:'Cash received',expense:'Cash paid out',transfer_in:'Transfer in',transfer_out:'Transfer out'};
const sourceTitle = row => ui(sourceLabels[row.source] || movementLabels[row.transaction_type] || 'Cash transaction');
const partyName = row => row.party_name || row.payee || row.customer_name;

function references(row) {
  const entries = [
    ['Source document',row.source_document_number],
    ['Journal reference',row.journal_number],
    ['Transaction number',row.transaction_number],
  ].filter(([,value])=>value);
  const recorded = row.reference;
  // Some older postings repeat a voucher or an internal number in the reference field.
  const primary = entries.find(([,value])=>value===recorded) || (recorded && ['Reference',recorded]) || entries[0] || ['Record ID',row.id];
  return [primary,...entries.filter(([,value])=>value!==primary[1])];
}

export function cashMovementSearchText(row) {
  return [sourceTitle(row),ui(movementLabels[row.transaction_type] || 'Cash transaction'),row.memo,row.description,
    partyName(row),row.treasury_account_name,row.counterparty_account_name,row.expense_account_name,row.transaction_date,
    ...(row.related_document_numbers||[]),...references(row).map(([,value])=>value)].filter(Boolean).join(' ');
}

export default function CashMovementList({rows,canOpenJournal=false,emptyText='No records in this section.'}) {
  if(!rows.length)return <p className="py-3 text-sm text-muted-foreground">{ui(emptyText)}</p>;
  return <ul className="min-w-0 divide-y rounded-xl border bg-white">
    {rows.map(row=>{
      const type=ui(movementLabels[row.transaction_type] || 'Cash transaction');
      const title=sourceTitle(row);
      const direction=treasuryDirection(row.transaction_type);
      const [primary,...otherReferences]=references(row);
      const memo=row.memo || row.description;
      const party=partyName(row);
      const details=[
        ['Movement',type],['Account',row.treasury_account_name],
        [direction===1?'From account':'Destination account',row.counterparty_account_name],
        ['Expense account',row.expense_account_name],['Related documents',row.related_document_numbers?.join(' · ')],...otherReferences,
      ].filter(([,value])=>value);
      return <li key={row.id}>
        <details className="group min-w-0">
          <summary className="grid min-h-12 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 p-3 text-sm focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 break-words font-semibold">{title}{party && ' · '+party}</span>
            <span className="row-span-2 flex items-center gap-1">
              <strong className="tabular-nums">{direction===1?'+':direction===-1?'−':''}{formatAccountingXAF(row.amount)}</strong>
              <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-muted-foreground group-open:rotate-180"/>
            </span>
            {row.transaction_date&&<span className="text-xs text-muted-foreground">{formatDate(row.transaction_date)}</span>}
            <span className="col-span-2 mt-1 whitespace-pre-line break-words text-slate-800"><span className="sr-only">{ui('Memo')} · </span>{memo || ui('No memo recorded')}</span>
            <span className="col-span-2 mt-1 break-all text-xs text-muted-foreground">{ui(primary[0])} · {primary[1]}</span>
          </summary>
          <div className="border-t px-3 py-2">
            <dl className="grid min-w-0 gap-x-4 gap-y-2 sm:grid-cols-2">
              {details.map(([label,value])=><div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{ui(label)}</dt>
                <dd className="break-words text-sm">{value}</dd></div>)}
            </dl>
            {canOpenJournal&&row.journal_id&&<Link to={'/accounting/journals/'+encodeURIComponent(row.journal_id)} className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-primary underline">{ui('View journal')}</Link>}
          </div>
        </details>
      </li>;
    })}
  </ul>;
}
