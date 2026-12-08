import FixedAssetPosition, {fixedAssetSection} from './FixedAssetPosition';
import ReportExport from '@/components/shared/ReportExport';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React from 'react';
import { formatXAF,formatAccountingXAF, formatDate } from '@/lib/formatters';
import { financialPosition } from '@/lib/financial-position';

function AccountRows({ title, rows, total,onAccountOpen }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
  const money=onAccountOpen?formatAccountingXAF:formatXAF;

  return <section className="mb-6"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h3>
    <div className="space-y-1">{rows.filter(r=>r.amount!==0).map(r=>{const Row=onAccountOpen?'button':'div';return <Row key={r.id} {...(onAccountOpen?{type:'button',onClick:()=>onAccountOpen(r),onDoubleClick:()=>onAccountOpen(r),'aria-haspopup':'dialog','aria-label':ui('View journal entries for {0}',r.name)}:{})} className={'flex w-full justify-between gap-4 border-b border-slate-100 py-2 text-left text-sm '+(onAccountOpen?'min-h-11 rounded hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary':'')}><span className="min-w-0 text-slate-700"><span className="mr-2 font-mono text-xs text-slate-400">{r.account_number}</span>{r.name}{r.note&&<small className="mt-1 block text-xs font-normal text-slate-500">{r.note}</small>}{r.is_active===false&&<span className="ml-2 text-xs text-slate-400">{ui("Inactive")}</span>}</span><strong className={'shrink-0 whitespace-nowrap tabular-nums '+(r.amount<0?'text-red-700':'text-slate-900')}>{money(r.amount)}</strong></Row>;})}</div>
    {!rows.some(r=>r.amount!==0)&&<p className="py-4 text-sm text-slate-400">{ui("No posted balance.")}</p>}
    <div className="mt-3 flex justify-between gap-3 border-t border-slate-300 pt-3 text-sm font-semibold"><span>{ui("Total ")}{title.toLowerCase()}</span><span className="whitespace-nowrap tabular-nums">{money(total)}</span></div>
  </section>;
}
export default function AccountPosition({accounts,balances,date,position,assetValues,taxAccountIds=[],missingAssetDetail=false,title=ui("Assets & liabilities"),onAccountOpen,workbook,exportDisabled=false}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
  const money=onAccountOpen?formatAccountingXAF:formatXAF;

  const p=position || financialPosition(accounts,balances),balanced=p.difference===0&&p.unclassified===0;
  const hasFixed=assetValues && (assetValues.rows.length>0 || assetValues.controls.some(account=>account.amount));
  const assetRows=hasFixed?assetValues.otherAssets:p.assets;
  const otherTotal=hasFixed?Math.round((p.totalAssets-assetValues.net)*100)/100:p.totalAssets;
  const assetHeading=hasFixed?'Other assets':'Assets';
  const liabilities=p.liabilities.map(row=>taxAccountIds.includes(row.id) ? {...row,note:ui('VAT posted on sales invoices, less payments and adjustments recorded in this account.')} : row);
  const earnings={id:'current-earnings',account_number:'',name:ui('Profit or loss awaiting transfer to retained earnings'),amount:p.earnings,
    note:ui('Income less expenses through the balance sheet date, after any transfers to retained earnings.')};
  const equity=[...p.equity.map(row => /^(share capital|capital social)$/i.test(row.name || '') ?
    {...row,note:ui('Capital contributed by shareholders in exchange for shares.')} : row),earnings];
  const document={title,metadata:[['As at',date||'Current posted balances']],notes:[...(p.earnings?[earnings.note]:[]),...liabilities.filter(r=>r.note&&r.amount).map(r=>r.account_number+' '+r.name+' — '+r.note),...(missingAssetDetail?[ui('Fixed asset detail is unavailable. Asset account balances are shown.')]:[]),balanced?'Assets equal liabilities plus equity.':`Reconciliation difference: ${p.difference} XAF. No balancing amount has been added.`,...(p.unclassified?[`${p.unclassified} balances require account classification.`]:[])],sections:[
    ...(hasFixed?[fixedAssetSection(assetValues)]:[]),
    ...[[assetHeading,assetRows,otherTotal],['Liabilities',liabilities,p.totalLiabilities],['Equity',equity,p.totalEquity]].map(([heading,rows,total])=>({title:heading,columns:['Account','Name',{label:'Amount',type:'money'}],rows:rows.filter(r=>r.amount!==0).map(r=>[r.account_number,r.name,r.amount]),totals:[['',`Total ${heading}`,total]]})),
    ...(hasFixed?[{title:ui('Accumulated depreciation accounts'),columns:[ui('Account'),ui('Name'),{label:ui('Credit balance'),type:'money'}],
      rows:assetValues.controls.map(a=>[a.account_number,a.name,-a.amount])}]:[]),
    {title:'Reconciliation',columns:['Measure',{label:'Amount',type:'money'}],rows:[['Assets',p.totalAssets],['Liabilities and equity',p.funding],['Difference',p.difference]]},
  ]};
  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-label={ui("T-shaped financial position")}>
    <header className="flex flex-wrap items-end justify-between gap-3 px-5 py-5 sm:px-7"><div><h2 className="text-xl font-semibold text-slate-900">{title}</h2><p className="mt-1 text-xs text-slate-500">{date?'As at '+formatDate(date)+'. ':''}{ui("Posted ledger balances · XAF")}</p></div><p className="text-xs text-slate-500">{ui("Negative balances reduce their section total.")}</p></header>
    {missingAssetDetail&&<p role="status" className="px-5 pb-3 text-sm text-amber-800">{ui('Fixed asset detail is unavailable. Asset account balances are shown.')}</p>}
    <div data-statement-export className="px-5 pb-4 sm:px-7"><ReportExport report={document} disabled={exportDisabled} getReport={workbook?kind=>kind==='xlsx'?workbook(document,p):document:undefined}/></div>
    {onAccountOpen&&<p className="px-5 pb-3 text-xs text-muted-foreground sm:px-7">{ui('Tap or double-click an account to view its journal entries.')}</p>}
    <div className="grid border-t-4 border-slate-800 md:grid-cols-2">
      <div className="flex min-w-0 flex-col p-5 sm:p-7"><div className="mb-6 border-b border-slate-200 pb-5"><p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">{ui("Assets")}</p><p className="mt-2 break-words text-3xl font-bold tabular-nums text-slate-950">{money(p.totalAssets)}</p><p className="mt-1 text-xs text-slate-500">{ui("What the company owns")}</p></div>
        {hasFixed&&<FixedAssetPosition values={assetValues} onAccountOpen={onAccountOpen}/>}
        <AccountRows title={ui(assetHeading)} rows={assetRows} total={otherTotal} onAccountOpen={onAccountOpen&&(row=>onAccountOpen(row,'asset'))}/><div className="mt-auto flex justify-between gap-3 border-y-2 border-slate-800 bg-slate-50 px-3 py-4 font-bold"><span>{ui("Total assets")}</span><span className="whitespace-nowrap tabular-nums">{money(p.totalAssets)}</span></div>
      </div>
      <div className="flex min-w-0 flex-col border-t-2 border-slate-800 p-5 sm:p-7 md:border-l-2 md:border-t-0"><div className="mb-6 border-b border-slate-200 pb-5"><p className="text-xs font-semibold uppercase tracking-wider text-blue-700">{ui("Liabilities & equity")}</p><p className="mt-2 break-words text-3xl font-bold tabular-nums text-slate-950">{money(p.funding)}</p><p className="mt-1 text-xs text-slate-500">{ui("Liabilities ")}{money(p.totalLiabilities)}{ui(" · Equity ")}{money(p.totalEquity)}</p></div>
        <AccountRows title={ui("Liabilities")} rows={liabilities} total={p.totalLiabilities} onAccountOpen={onAccountOpen&&(row=>onAccountOpen(row,'liability'))}/><AccountRows title={ui("Equity")} rows={equity} total={p.totalEquity} onAccountOpen={onAccountOpen&&(row=>onAccountOpen(row,'equity'))}/>
        <div className="mt-auto flex justify-between gap-3 border-y-2 border-slate-800 bg-slate-50 px-3 py-4 font-bold"><span>{ui("Total liabilities & equity")}</span><span className="whitespace-nowrap tabular-nums">{money(p.funding)}</span></div>
      </div>
    </div>
    <footer className={'border-t px-5 py-4 text-sm sm:px-7 '+(balanced?'border-emerald-200 bg-emerald-50 text-emerald-800':'border-slate-200 bg-slate-50 text-slate-900')}><strong>{balanced?ui("Assets equal liabilities plus equity."):'Difference: '+money(p.difference)}</strong>{!balanced&&<p className="mt-1 text-xs">{ui("Review the ledger and account classifications. No balancing amount has been added.")}</p>}{p.unclassified>0&&<p className="mt-1 text-xs">{p.unclassified}{ui(" posted account balances need a valid account classification.")}</p>}</footer>
  </section>;
}
