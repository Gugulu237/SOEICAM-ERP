import {datedAccountingPath,journalReviewPath} from '@/lib/accounting-review-path';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import FinancePeriodControls from './FinancePeriodControls';
import ReportExport from '@/components/shared/ReportExport';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import { cashFlowDocument } from '@/lib/report-models';
import {cashFlowWorkbook} from '@/lib/financial-statement-workbooks';
import StatementExcelComparison from './StatementExcelComparison';
import {statementComparisonPeriod} from '@/lib/statement-comparison';

/* localized-messages */
import { sourceMessage, uiMessage } from '@/lib/i18n';

/* localized-interface */
import { getLocale, ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { erp } from '@/api/erpClient';
import { Link } from '@/lib/router';
import { businessDate } from '@/lib/business-date';
import { cashFlowCsv, cashFlowDates, cashSpending, CASH_FLOW_ACTIVITIES } from '@/lib/cash-flow';
import {buildCashAllocationDrilldown} from '@/lib/statement-drilldown';
import StatementAccountDrilldown from './StatementAccountDrilldown';
import { formatDate } from '@/lib/formatters';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ChevronDown, ChevronRight, Download, RefreshCw } from 'lucide-react';

const selectClass = 'h-10 rounded-md border border-slate-200 bg-white px-3 text-sm';
const amount = value => <span className="whitespace-nowrap tabular-nums">{Number(value).toLocaleString(getLocale(), { maximumFractionDigits: 2 })}{ui(" XAF")}</span>;
const operationGrid = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 md:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))] md:gap-x-4';
export default function CashFlowStatement({period,standalonePeriod,onPeriodChange,reviewPath,canOpenJournal=false,comparisonPeriod,periodValid=true}={}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
  const phone = usePhoneLayout();

  const initialRange = useMemo(() => { const to = businessDate(); return { from: to.slice(0, 4) + '-01-01', to }; }, []);
  const [localRange, setRange] = useState(initialRange), [report, setReport] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  const [search, setSearch] = useState(''), [account, setAccount] = useState('all'), [activity, setActivity] = useState('all'), [page, setPage] = useState(1);
  const [drilldown,setDrilldown]=useState(null);
  const [showHistory,setShowHistory]=useState(false);
  const [localValid,setLocalValid]=useState(true),[choice,setChoice]=useState('none');
  const range=period||standalonePeriod||localRange,valid=period?periodValid:localValid;
  const previous=period?comparisonPeriod:statementComparisonPeriod(range,choice);
  const request = useRef(0);
  const run = useCallback(async dates => {
    const version = ++request.current;
    setError(''); setLoading(true); setDrilldown(null); setShowHistory(false);
    try {
      cashFlowDates(dates.from, dates.to);
      const { data } = await erp.functions.invoke('fieldOps', { action: 'cashFlowReport', ...dates });
      if (version !== request.current) return;
      setReport(data); setPage(1); setAccount('all'); setActivity('all'); setSearch('');
    } catch (e) { if (version === request.current) { setError(e.message || sourceMessage("Cash flow could not be loaded")); setReport(null); } }
    finally { if (version === request.current) setLoading(false); }
  }, []);
  const appliedPeriod=period||standalonePeriod||initialRange;
  const {from:appliedFrom,to:appliedTo}=appliedPeriod;
  const returnPath=reviewPath||datedAccountingPath('/accounting/cash-flow',range);
  useEffect(() => { run({from:appliedFrom,to:appliedTo}); return () => { request.current++; }; }, [appliedFrom,appliedTo,run]);
  const history = useMemo(() => !showHistory ? [] : (report?.history || []).filter(h => {
    const q = search.trim().toLowerCase();
    return (account === 'all' || h.cash_account_ids.includes(account)) && (activity === 'all' || (activity === 'transfer' ? h.internal_transfer > 0 : h.allocations.some(a => a.activity === activity))) && (!q || [h.journal_number, h.description, h.reference, ...h.cash_accounts, ...h.counterpart_accounts].join(' ').toLowerCase().includes(q));
  }), [report, search, account, activity, showHistory]);
  const pages = Math.max(1, Math.ceil(history.length / 50)), shown = history.slice((page - 1) * 50, page * 50);
  const exportDisabled = !valid || loading || !!error || !report || range.from !== report.from || range.to !== report.to;
  const getReport=kind=>{
    const document=cashFlowDocument(report);
    if(kind!=='xlsx')return document;
    if(!previous)return cashFlowWorkbook(document,report);
    return erp.functions.invoke('fieldOps',{action:'cashFlowReport',...previous}).then(({data})=>{
      if(data?.from!==previous.from||data?.to!==previous.to)throw Error(ui('The comparison period could not be loaded.'));
      return cashFlowWorkbook(document,report,data);
    });
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([cashFlowCsv(report)], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a'); link.href = url; link.download = `SOEICAM-Cash-Flow-${report.from}-to-${report.to}.csv`; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const spending = report ? cashSpending(report) : [];
  const openOperation = (activityKey, operation, paymentsOnly = false) => {
    const title = paymentsOnly ? operation.purpose : ui(operation.label);
    try {
      const detail = buildCashAllocationDrilldown(report, {
        title, activity: activityKey, paymentsOnly,
        ...(paymentsOnly ? {label:operation.label,accountId:operation.account_id} : {operationKey:operation.key}),
        expectedInflow: paymentsOnly ? 0 : operation.inflow, expectedOutflow: operation.outflow,
      });
      setDrilldown({title,detail});
    } catch (cause) {
      setDrilldown({title,error:cause.message});
    }
  };
  const exports = <>
    <Button type="button" variant="outline" disabled={exportDisabled} onClick={download}><Download size={15} aria-hidden="true"/>{ui("Export statement & history")}</Button>
    <ReportExport disabled={exportDisabled} getReport={getReport} />
  </>;
  return <div className="min-w-0 space-y-4">
    {!period&&<FinancePeriodControls phone={phone} valid={valid} period={range} className="flex flex-wrap items-end gap-3 print:hidden">
      <AccountingPeriodPicker idPrefix="cashflow" from={range.from} to={range.to} onChange={dates=>{
        if(dates.from===range.from&&dates.to===range.to)return;
        if(onPeriodChange)return onPeriodChange(dates);
        setRange(dates);return run(dates);
      }} onValidityChange={setLocalValid}/>
      <StatementExcelComparison choice={choice} onChange={setChoice} period={previous}/>
    </FinancePeriodControls>}
    <div className="flex flex-wrap items-start gap-2 print:hidden">
      <Button type="button" variant="outline" disabled={loading||!valid} onClick={()=>run(range)}><RefreshCw size={15} className={loading?'animate-spin':''}/>{loading ? ui("Running report...") : ui("Run cash flow")}</Button>
      {phone?<details data-statement-export className="group min-w-0 flex-1 rounded-lg border bg-white open:basis-full">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-medium [&::-webkit-details-marker]:hidden">{ui('Export report')}<ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open:rotate-180"/></summary>
        <div className="flex flex-wrap gap-2 border-t p-2">{exports}</div>
      </details>:<div data-statement-export className="flex flex-wrap gap-2">{exports}</div>}
    </div>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">{uiMessage(error)} <span>{ui("Correct the issue and choose Run cash flow to retry.")}</span></div>}
    {loading && <p role="status" className="text-sm text-slate-500">{ui("Reading the posted cash ledger and checking balances...")}</p>}
    {report && !loading && <>
      <div><h2 className="text-xl font-semibold text-slate-900">{ui("Cash-flow statement")}</h2><p className="text-sm text-slate-600">{formatDate(report.from)} – {formatDate(report.to)}{ui(" · Direct method · XAF")}</p><p className="mt-1 text-xs text-slate-500">{ui("Generated ")}{new Date(report.generated_at).toLocaleString()}</p></div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
        {[[ui('Opening cash'),report.opening], [ui('Cash received'),report.inflow], [ui('Cash spent'),report.outflow], [ui('Net change in cash'),report.net], [ui('Closing cash'),report.closing]].map(([label,value],index,array) => <div key={label} className={'min-w-0 rounded-xl border p-3 sm:p-4 ' + (index===array.length-1?'bg-slate-50 text-slate-950':'bg-white')}>
          <p className="text-xs font-medium sm:text-sm">{label}</p>
          <p className="mt-1 break-words text-base font-semibold tabular-nums sm:text-lg [&>span]:whitespace-normal">{amount(value)}</p>
        </div>)}
      </div>
      <p className="text-xs text-muted-foreground">{ui('Receipts are dated when funds reach a cash, bank or mobile-money account. Unpaid invoices stay outside cash flow.')}</p>
      <section className="rounded-lg border bg-white p-4">
        <h3 className="mb-2 font-semibold">{ui('Cash spent by purpose')}</h3>
        {spending.map(item=><button type="button" key={JSON.stringify([item.activity,item.label,item.account_id])}
          className="flex min-h-11 w-full items-center justify-between gap-3 border-t py-2 text-left text-sm hover:bg-slate-50"
          aria-haspopup="dialog" onClick={()=>openOperation(item.activity,item,true)}>
          <span><span className="block font-medium">{item.purpose}</span>{item.account_id&&<span className="text-xs text-muted-foreground">{ui(item.label)}</span>}</span>
          {amount(item.outflow)}
        </button>)}
        {!report.outflow&&<p className="text-sm text-muted-foreground">{ui('No cash payments in this period.')}</p>}
      </section>
      {!!report.opening_adjustments&&<p className="rounded-lg border bg-white p-3 text-sm">{ui('Opening balance imports')}: {amount(report.opening_adjustments)}. {ui('These migration balances are excluded from operating cash receipts and payments.')}</p>}
      {!!report.issues.length && <details className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
        <summary className="cursor-pointer font-semibold">{ui('Review required - ')}{report.issues.length}{ui(' issue')}{report.issues.length===1?'':'s'}</summary>
        {report.activities.some(a=>a.key==='unclassified'&&a.operations.length>0)&&<p className="mt-2">{ui('Expand an operation under Needs classification to review its journal entries.')}</p>}
        <ul className="mt-2 list-disc space-y-1 pl-5">{report.issues.slice(0,20).map((issue,index)=><li key={index}>{uiMessage(issue)}</li>)}</ul>
        {report.issues.length>20 && <p className="mt-2">{ui('Showing the first 20 issues. Export the statement for the complete review list.')}</p>}
      </details>}
      <section aria-label={ui('Cash flow by operation')} className="overflow-hidden rounded-xl border bg-white">
        <div className="border-b p-4">
          <h3 className="font-semibold">{ui('Cash flow by operation')}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{ui('Select an operation to see the receipts and payments included in its total.')}</p>
        </div>
        <div aria-hidden="true" className={operationGrid+' border-b px-3 py-2 text-right text-xs text-muted-foreground sm:px-4'}>
          <span className="text-left">{ui('Operation')}</span><span className="hidden md:block">{ui('Receipts')}</span><span className="hidden md:block">{ui('Payments')}</span><span>{ui('Net cash')}</span>
        </div>
        {report.activities.filter(a=>a.key!=='unclassified' || a.operations.length).map(a=><section key={a.key} aria-label={ui(a.label)}>
          <div className={operationGrid+' border-y border-slate-100 bg-slate-50 px-3 py-3 text-sm font-semibold sm:px-4'}>
            <h4>{ui(a.label)}</h4>
            <span className="hidden text-right md:block">{amount(a.inflow)}</span><span className="hidden text-right md:block">{amount(a.outflow)}</span>
            <span className="text-right">{amount(a.net)}</span>
          </div>
          {a.operations.map((operation,index)=>{
            const amountId = 'cashflow-'+a.key+'-'+index;
            return <button key={operation.key} type="button" aria-haspopup="dialog"
            aria-label={ui('View journal entries for {0}',ui(operation.label))}
            aria-describedby={amountId+'-in '+amountId+'-out '+amountId+'-net'}
            onClick={()=>openOperation(a.key,operation)} onDoubleClick={()=>openOperation(a.key,operation)}
            className={operationGrid+' min-h-12 w-full border-b border-slate-100 px-3 py-3 text-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary sm:px-4'}>
            <span className="flex min-w-0 items-center gap-2 text-left"><ChevronRight size={16} aria-hidden="true" className="shrink-0 text-slate-500"/><span className="break-words">{ui(operation.label)}</span></span>
            <span id={amountId+'-in'} className="hidden text-right text-emerald-800 md:block"><span className="sr-only">{ui('Receipts')} </span>{amount(operation.inflow)}</span>
            <span id={amountId+'-out'} className="hidden text-right md:block"><span className="sr-only">{ui('Payments')} </span>{amount(operation.outflow)}</span>
            <span id={amountId+'-net'} className="text-right font-medium"><span className="sr-only">{ui('Net cash')} </span>{amount(operation.net)}</span>
          </button>;
          })}
          {!a.operations.length && <p className="px-4 py-2.5 text-xs text-muted-foreground">{ui('No cash movements')}</p>}
        </section>)}
        <div className={operationGrid+' border-t bg-slate-50 px-3 py-3.5 text-sm font-bold sm:px-4'}>
          <span>{ui('Net change in cash')}</span><span className="hidden text-right md:block">{amount(report.inflow)}</span>
          <span className="hidden text-right md:block">{amount(report.outflow)}</span><span className="text-right">{amount(report.net)}</span>
        </div>
      </section>
      <div className="rounded-lg border bg-white p-4 text-sm"><p><strong>{ui("Reconciliation:")}</strong> {amount(report.opening)}{ui(" opening + ")}{amount(report.net)}{ui(" net movement")}{!!report.opening_adjustments&&<>{ui(' + opening balance imports ')}{amount(report.opening_adjustments)}</>}{ui(' = ')}{amount(report.closing)}{ui(" closing. Difference: ")}{amount(report.reconciliation_difference)}.</p><p className="mt-2 text-slate-600">{ui("Internal transfers of ")}{amount(report.internal_transfers)}{ui(" are excluded from external receipts and payments. These include cashier handovers, transfers between treasury accounts and asset replacement savings.")}</p></div>
      <details className="rounded-lg border bg-white"><summary className="cursor-pointer p-4 text-sm font-semibold">{ui("Cash account reconciliation")}</summary><div className="overflow-x-auto"><table className="w-full text-sm"><caption className="sr-only">{ui("Cash account reconciliation")}</caption><thead className="bg-slate-50"><tr><th className="p-3 text-left">{ui("Cash account")}</th><th className="p-3 text-right">{ui("Opening")}</th>{report.components.some(a=>a.opening_adjustments)&&<th className="p-3 text-right">{ui("Opening balance imports")}</th>}<th className="p-3 text-right">{ui("Cash debits")}</th><th className="p-3 text-right">{ui("Cash credits")}</th><th className="p-3 text-right">{ui("Closing")}</th></tr></thead><tbody>{report.components.map(a => <tr key={a.account_id} className="border-t"><th className="p-3 text-left font-normal">{a.number} · {a.name}</th><td className="p-3 text-right">{amount(a.opening)}</td>{report.components.some(c=>c.opening_adjustments)&&<td className="p-3 text-right">{amount(a.opening_adjustments||0)}</td>}<td className="p-3 text-right">{amount(a.inflow)}</td><td className="p-3 text-right">{amount(a.outflow)}</td><td className="p-3 text-right font-medium">{amount(a.closing)}</td></tr>)}</tbody></table><p className="p-4 text-xs text-slate-500">{ui("Account debits and credits include internal transfers. Opening and closing amounts come from dated journals; unposted treasury opening balances are not invented as cash receipts.")}</p></div>
        <p className="px-4 pb-4 text-xs text-muted-foreground">{ui('This report uses posted journals and their dated reversals. Unpaid invoices and depreciation do not generate cash movements.')}</p>
      </details>
      <section className="rounded-lg border bg-white print:hidden">
        <button type="button" aria-expanded={showHistory} aria-controls="cashflow-history" onClick={()=>setShowHistory(open=>!open)}
          className="flex min-h-12 w-full items-center justify-between gap-2 rounded-lg p-4 text-left text-sm font-semibold hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-primary">
          {ui('Cash movement history')}<ChevronDown size={16} aria-hidden="true" className={showHistory?'rotate-180':''}/>
        </button>
        <div id="cashflow-history" hidden={!showHistory}>{showHistory && <div className="border-t p-4">
        <p className="mb-3 text-xs text-slate-500">{ui("Filters below affect history only. The statement above always covers all company cash. Exports include the complete statement and unfiltered history.")}</p>
        <div className="mb-4 flex flex-wrap gap-3">
          <Input aria-label={ui("Search cash history")} className="max-w-xs" placeholder={ui("Search journal, reference, purpose, account...")} value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
          <select aria-label={ui("Filter history by cash account")} className={selectClass} value={account} onChange={e => { setAccount(e.target.value); setPage(1); }}><option value="all">{ui("All cash accounts")}</option>{report.components.map(a => <option key={a.account_id} value={a.account_id}>{a.number} · {a.name}</option>)}</select>
          <select aria-label={ui("Filter history by activity")} className={selectClass} value={activity} onChange={e => { setActivity(e.target.value); setPage(1); }}><option value="all">{ui("All movements")}</option>{Object.entries(CASH_FLOW_ACTIVITIES).map(([key, label]) => <option key={key} value={key}>{ui(label)}</option>)}<option value="transfer">{ui("Internal transfers")}</option></select>
        </div>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-slate-50"><tr><th className="p-2 text-left">{ui("Date / journal")}</th><th className="p-2 text-left">{ui("Purpose and accounts")}</th><th className="p-2 text-left">{ui("Activity")}</th><th className="p-2 text-right">{ui("Cash debits")}</th><th className="p-2 text-right">{ui("Cash credits")}</th></tr></thead><tbody>
          {shown.map(h => <tr key={h.id} className="border-b align-top"><td className="p-2 whitespace-nowrap">{formatDate(h.date)}<br />{canOpenJournal?<Link className="font-medium text-primary underline" to={journalReviewPath(h.id,returnPath)}>{h.journal_number}</Link>:h.journal_number}</td><td className="max-w-md p-2"><p>{h.description || ui("Cash movement")}</p><p className="text-xs text-slate-500">{h.cash_accounts.join(' ↔ ')}</p><details className="mt-1 text-xs"><summary className="cursor-pointer text-blue-700">{ui("Reference and counterpart accounts")}</summary><p className="break-all">{h.reference || ui("No reference")} · {h.source}</p>{h.counterpart_accounts.map(a => <p key={a}>{a}</p>)}</details></td><td className="p-2 text-xs">{h.allocations.map((a, i) => <p key={i}>{ui(CASH_FLOW_ACTIVITIES[a.activity])} · {ui(a.label)}: {amount(a.inflow || -a.outflow)}</p>)}{h.internal_transfer > 0 && <p className="text-blue-700">{ui("Internal transfer · ")}{amount(h.internal_transfer)}</p>}{h.review && <p className="mt-1 text-slate-700">{uiMessage(h.review)}</p>}</td><td className="p-2 text-right">{amount(h.inflow)}</td><td className="p-2 text-right">{amount(h.outflow)}</td></tr>)}
          {!shown.length && <tr><td colSpan={5} className="p-8 text-center text-slate-500">{ui("No cash movements match this period and filter.")}</td></tr>}
        </tbody></table></div>
        <div className="mt-3 flex items-center justify-between gap-2 text-sm"><span>{history.length}{ui(" movements · Page ")}{page}{ui(" of ")}{pages}</span><div className="flex gap-2"><Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{ui("Previous")}</Button><Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>{ui("Next")}</Button></div></div>
        </div>}</div>
      </section>
    </>}
    {drilldown&&<StatementAccountDrilldown {...drilldown} canOpenJournal={canOpenJournal} reviewPath={returnPath} onClose={()=>setDrilldown(null)}/>}
  </div>;
}
