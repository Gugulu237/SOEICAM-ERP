
/* localized-messages */
import { sourceMessage, uiMessage } from '@/lib/i18n';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import { readAll } from '@/lib/field-pos';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import {ArrowLeft,Download} from 'lucide-react';
import React, { useState, useEffect, useMemo } from "react";
import { erp, invalidateERPReads } from "@/api/erpClient";
import { useNavigate, useSearchParams } from "@/lib/router";
import { formatDate } from "@/lib/formatters";
import { computeActivity, validStatementRange } from "@/lib/statements";
import { ledgerStatuses } from '@/server/domain/journal-validation';
import { accountingPeriodRange } from '@/lib/accounting-period';
import { businessDate } from '@/lib/business-date';
import PageHeader from "@/components/shared/PageHeader";
import IncomeStatement from "@/components/accounting/IncomeStatement";
import StatementAccountDrilldown from '@/components/accounting/StatementAccountDrilldown';
import {buildStatementAccountDrilldown} from '@/lib/statement-drilldown';
import {syncAssetDepreciation} from '@/lib/asset-depreciation-client';
import DepreciationStatus from '@/components/assets/DepreciationStatus';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {Button} from '@/components/ui/button';
import BalanceSheet from "@/components/accounting/BalanceSheet";
import CashFlowStatement from "@/components/accounting/CashFlowStatement";
import FinancePeriodControls from '@/components/accounting/FinancePeriodControls';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import StatementExcelComparison from '@/components/accounting/StatementExcelComparison';
import {statementComparisonPeriod} from '@/lib/statement-comparison';
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

async function loadStatementLedger(includeAssets = false) {
  // Saved schedules determine eligible completed months; report dates only
  // filter the ledger and never authorize a future depreciation posting.
  const depreciation = await syncAssetDepreciation();
  invalidateERPReads();
  const [accounts, journals, lines, postingRules, assetRegister] = await Promise.all([
    readAll(erp.entities.Account, {}, "account_number"),
    readAll(erp.entities.JournalEntry, { status: {$in: ledgerStatuses} }, "-entry_date"),
    readAll(erp.entities.JournalLine, {}, "-created_date"),
    // Mapping access must not prevent an existing reader opening book reports.
    // A failed lookup disables only the VAT-inclusive presentation.
    readAll(erp.entities.PostingRule, {rule_key:'tax_payable'}, "id").catch(()=>null),
    includeAssets ? Promise.all([
      readAll(erp.entities.FixedAsset, {}, "id"),
      readAll(erp.entities.DepreciationEntry, {}, "id"),
    ]).then(([assets, entries]) => ({assets: assets || [], entries: entries || []})).catch(() => null) : null,
  ]);
  accounts.sort((a, b) => String(a.account_number || '').localeCompare(String(b.account_number || ''), undefined, {numeric:true}));
  return {accounts, journalsById:Object.fromEntries(journals.map(j => [j.id,j])), lines, postingRules, depreciation, assetRegister};
}

export default function FinancialStatements() {
  const [params, setParams] = useSearchParams();
  const today = businessDate();
  const linkedPeriod = accountingPeriodRange({
    mode: 'custom', from: params.get('from'), to: params.get('to'),
  }, {maxDate: today});
  const initialPeriod = linkedPeriod || {from: today.slice(0,4) + '-01-01', to: today};
  return <StatementsWorkspace key={initialPeriod.from + '/' + initialPeriod.to} params={params} setParams={setParams} initialPeriod={initialPeriod}/>;
}

function StatementsWorkspace({params, setParams, initialPeriod}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const navigate = useNavigate();
  const phone=usePhoneLayout();
  const tab = ['pnl', 'balance', 'cashflow'].includes(params.get('tab')) ? params.get('tab') : 'pnl';
  const [accounts, setAccounts] = useState([]);
  const [journalsById, setJournalsById] = useState({});
  const [lines, setLines] = useState([]);
  const [assetRegister, setAssetRegister] = useState(null);
  const [postingRules, setPostingRules] = useState([]);
  const [error, setError] = useState('');
  const {isAdmin,principalRole}=useCurrentUser();
  const [depreciation,setDepreciation]=useState(null),[version,setVersion]=useState(0);
  useEffect(()=>{const refresh=()=>setVersion(v=>v+1);window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh);},[]);
  const [period, setPeriod] = useState(initialPeriod);
  const [periodValid,setPeriodValid]=useState(true),[comparisonChoice,setComparisonChoice]=useState('none');
  const comparisonPeriod=statementComparisonPeriod(period,comparisonChoice);
  const {from: fromDate, to: toDate} = period;
  const periodLabel = tab === 'balance' ? ui('Closing balance as at {0}', formatDate(toDate)) : `${formatDate(fromDate)} - ${formatDate(toDate)}`;
  const [loading, setLoading] = useState(true);
  const [drilldown,setDrilldown]=useState(null);

  useEffect(() => {
    if (tab === 'cashflow') return;
    let active = true;
    setLoading(true); setError('');
    loadStatementLedger(tab === 'balance').then(snapshot => {
      if (!active) return;
      setAccounts(snapshot.accounts);
      setAssetRegister(snapshot.assetRegister);
      setJournalsById(snapshot.journalsById);
      setLines(snapshot.lines);
      setPostingRules(snapshot.postingRules);
      setDepreciation(snapshot.depreciation);
      setLoading(false);
    }).catch(e => { if (active) setError(e.message || sourceMessage("Could not load statements")); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [tab, version]);

  const statement = useMemo(
    () => {
      try { return {activity: computeActivity({ accounts, journalsById, lines, fromDate, toDate }), error: ''}; }
      catch (cause) { return {activity: {}, error: cause.message}; }
    },
    [accounts, journalsById, lines, fromDate, toDate]
  );
  const activity = statement.activity, reportError = error || statement.error;
  const refreshStatement = async ({fromDate:selectedFrom, toDate:selectedTo}) => {
    if (!validStatementRange(selectedFrom,selectedTo)) throw Error(sourceMessage('Choose a valid date range.'));
    const snapshot = await loadStatementLedger();
    const freshActivity = computeActivity({...snapshot, fromDate:selectedFrom, toDate:selectedTo});
    return {...snapshot, activity:freshActivity};
  };
  function showExports() {
    const target = document.querySelector('[data-statement-export]');
    if (!target) return;
    if (target.tagName === 'DETAILS') target.open = true;
    target.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'});
    target.querySelector('button:not(:disabled), summary')?.focus({preventScroll:true});
  }
  const openAccount=selection=>{
    // Opening a detail is a local read of the exact rendered snapshot. Do not
    // call loadStatementLedger here: that refresh also checks depreciation.
    try{setDrilldown({title:selection.title,detail:buildStatementAccountDrilldown({accounts,journalsById,lines,fromDate,toDate,...selection})});}
    catch(cause){setDrilldown({title:selection.title,error:cause.message});}
  };

  return (
    <div data-sleek-financial-reports>
      {phone?<header className="mb-4 flex items-center gap-3"><Button size="icon" variant="outline" className="h-12 w-12 shrink-0 rounded-xl" aria-label={ui('Accounting')} onClick={()=>navigate('/accounting')}><ArrowLeft size={20}/></Button><div className="min-w-0 flex-1"><h1 className="text-xl font-bold">{ui('Financial Statements')}</h1></div><Button size="icon" variant="outline" className="h-12 w-12 rounded-xl" aria-label={ui('Export report')} onClick={showExports}><Download size={20}/></Button></header>:<>      <PageHeader back={{onClick:() => navigate("/accounting"),label:ui(" Accounting")}}
        title={ui("Financial Statements")}
        subtitle={tab === 'cashflow' ? ui("Cash receipts, payments and movement history") : periodLabel}
      /></>}


      <FinancePeriodControls phone={phone} label={periodLabel} valid={periodValid} className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border bg-white p-3 print:hidden">
        <AccountingPeriodPicker from={fromDate} to={toDate} onChange={setPeriod} onValidityChange={setPeriodValid} idPrefix="statements-period" className="min-w-0 flex-1" />
        <StatementExcelComparison choice={comparisonChoice} onChange={setComparisonChoice} period={comparisonPeriod}/>
        {tab!=='cashflow'&&<Button variant="outline" disabled={loading||!periodValid} onClick={() => setVersion(v => v + 1)}>{ui('Refresh')}</Button>}
      </FinancePeriodControls>

      {!phone&&tab!=='cashflow'&&!loading&&!error&&<DepreciationStatus status={depreciation} canManage={isAdmin} />}

      {phone&&tab!=='cashflow'&&!loading&&(depreciation?.pending_count>0||depreciation?.issues?.length>0)&&<p role="status" className="mb-4 rounded-xl border bg-white p-3 text-xs text-amber-800">{ui('Depreciation review required')} · {ui('Open depreciation controls below before relying on profit.')}</p>}
      <Tabs value={tab} onValueChange={value => setParams(query => { query.set('tab',value); return query; })}>
        <TabsList className={phone?"grid h-auto w-full grid-cols-3 gap-1 rounded-xl p-1 print:hidden [&_button]:min-h-11 [&_button]:whitespace-normal [&_button]:px-1 [&_button]:leading-tight":"print:hidden"}>
          <TabsTrigger value="pnl">{ui(phone?"Profit & loss":"Income Statement")}</TabsTrigger>
          <TabsTrigger value="balance">{ui("Balance Sheet")}</TabsTrigger>
          <TabsTrigger value="cashflow">{ui("Cash Flow")}</TabsTrigger>
        </TabsList>
        <TabsContent value="pnl" className="mt-4">
          {loading ? <p role="status">{ui("Loading statements...")}</p> : reportError ? <p role="alert">{uiMessage(reportError)}</p> : !validStatementRange(fromDate,toDate) ? <p role="alert">{ui("Choose a valid date range.")}</p> : <IncomeStatement depreciation={depreciation} accounts={accounts} activity={activity} postingRules={postingRules} journalsById={journalsById} lines={lines} fromDate={fromDate} toDate={toDate} refreshStatement={refreshStatement} comparisonPeriod={comparisonPeriod} periodValid={periodValid} canCorrectSetup={principalRole==='admin'} onAccountOpen={openAccount} />}
        </TabsContent>
        <TabsContent value="balance" className="mt-4">
          {loading ? <p role="status">{ui("Loading statements...")}</p> : reportError ? <p role="alert">{uiMessage(reportError)}</p> : !validStatementRange(fromDate,toDate) ? <p role="alert">{ui("Choose a valid date range.")}</p> : <BalanceSheet taxAccountIds={(postingRules || []).filter(rule=>rule.is_active!==false && rule.rule_key==='tax_payable').map(rule=>rule.account_id)} assetRegister={assetRegister} accounts={accounts} activity={activity} date={toDate} fromDate={fromDate} journalsById={journalsById} lines={lines} comparisonPeriod={comparisonPeriod} periodValid={periodValid} onAccountOpen={openAccount} />}
        </TabsContent>
        <TabsContent value="cashflow" className="mt-4">
          <CashFlowStatement period={period} comparisonPeriod={comparisonPeriod} periodValid={periodValid}/>
        </TabsContent>
      </Tabs>
      {phone&&tab!=='cashflow'&&!loading&&!error&&<details className="mt-4 rounded-xl border bg-white p-3"><summary className="min-h-8 cursor-pointer text-xs font-semibold">{ui('Depreciation controls')}</summary><DepreciationStatus status={depreciation} canManage={isAdmin}/></details>}
      {drilldown&&<StatementAccountDrilldown {...drilldown} onClose={()=>setDrilldown(null)}/>}
    </div>
  );
}
