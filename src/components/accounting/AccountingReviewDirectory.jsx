import React, {useState} from 'react';
import {BookOpen, ChevronDown, ChevronRight, FileText} from 'lucide-react';
import {Link} from '@/lib/router';
import {ui} from '@/lib/i18n';
import {datedAccountingPath} from '@/lib/accounting-review-path';
import AccountingPeriodPicker from './AccountingPeriodPicker';
import FinancePeriodControls from './FinancePeriodControls';

const primaryGroups = [
  {label:'Financial Statements', icon:FileText, links:[
    ['Profit & loss','/accounting/statements','pnl'],
    ['Balance Sheet','/accounting/statements','balance'],
    ['Cash Flow','/accounting/statements','cashflow'],
  ]},
  {label:'Books and journals', icon:BookOpen, links:[
    ['Trial Balance','/accounting/trial-balance'],
    ['General Ledger','/accounting/ledger'],
    ['Journal Entries','/accounting','journals'],
  ]},
];

function DirectoryLink({label, to, disabled}) {
  const content=<><span className="min-w-0 break-words">{ui(label)}</span><ChevronRight size={15} aria-hidden="true" className="shrink-0"/></>;
  const style='flex min-h-11 min-w-0 items-center justify-between gap-2 px-3 py-2 text-sm font-medium';
  return disabled?<span aria-disabled="true" className={style+' text-muted-foreground'}>{content}</span>
    :<Link to={to} className={style+' text-slate-900 hover:bg-slate-50 focus-visible:outline-primary'}>{content}</Link>;
}

export default function AccountingReviewDirectory({period,today,onPeriodChange,canOpen,canAdjust}) {
  const [valid,setValid]=useState(true);
  const reportPath=(path,tab)=>datedAccountingPath(path,period,{tab,review:'audit'});
  const supporting=[
    ['Chart of Accounts',reportPath('/accounting','accounts')],
    ['Cash Flow & History',reportPath('/accounting/cash-flow')],
    ['Payments',reportPath('/accounting','payments')],
    ['Receivables',datedAccountingPath('/accounting/receivables',period)],
    ['Payables',datedAccountingPath('/accounting/payables',period)],
    ['Treasury','/accounting/treasury'], ['Fixed Assets','/accounting/assets'],
    ['Recurring expenses','/accounting/recurring-expenses'],
    ['Inventory Audit & Adjustments','/accounting/inventory'],
    ['Expenses','/expenses'],
    ['Expired returns & dégustations','/accounting/recovery'],
    ...(canAdjust?[['Quantity adjustments','/accounting/inventory?view=adjustments']]:[]),
  ];
  const controls=[
    ['Periods',reportPath('/accounting','periods')],
    ['Posting Rules',reportPath('/accounting','rules')],
    ['Opening balances','/accounting/opening-position'],
  ];
  return <section className="min-w-0 space-y-3" aria-label={ui('Audit review')}>
    <FinancePeriodControls phone title={ui('Review period')} period={period} valid={valid}>
      <AccountingPeriodPicker {...period} maxDate={today} idPrefix="accounting-review-period" onValidityChange={setValid} onChange={onPeriodChange}/>
    </FinancePeriodControls>
    <nav aria-label={ui('Financial reports')} className="grid min-w-0 gap-3 sm:grid-cols-2">
      {primaryGroups.map(({label,icon:Icon,links})=>{
        const visible=links.filter(([,path])=>canOpen(path));
        if(!visible.length)return null;
        return <section key={label} className="min-w-0 overflow-hidden rounded-xl border bg-white">
          <h2 className="flex items-center gap-2 border-b bg-slate-50 px-3 py-2 text-sm font-semibold"><Icon size={16} aria-hidden="true"/>{ui(label)}</h2>
          <div className="divide-y">{visible.map(([name,path,tab])=><DirectoryLink key={name} label={name} to={reportPath(path,tab)} disabled={!valid}/>)}</div>
        </section>;
      })}
    </nav>
    <div className="grid items-start gap-2 sm:grid-cols-2">
      {[['Supporting records',supporting],['Accounting controls',controls]].map(([label,links])=>{
        const visible=links.filter(([,path])=>canOpen(path));
        if(!visible.length)return null;
        return <details key={label} className="group min-w-0 rounded-xl border bg-white">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            {ui(label)}<ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open:rotate-180"/>
          </summary>
          <nav aria-label={ui(label)} className="divide-y border-t">{visible.map(([name,path])=><DirectoryLink key={name} label={name} to={path}/>)}</nav>
        </details>;
      })}
    </div>
  </section>;
}
