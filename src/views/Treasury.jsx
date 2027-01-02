import {treasuryRegisterSections,treasuryDirection} from '@/lib/operational-workbooks';
import ReportExport from '@/components/shared/ReportExport';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import {permitsWorkspace} from '@/lib/workspace-navigation';
import FinancePeriodControls from '@/components/accounting/FinancePeriodControls';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import { readAll } from '@/lib/field-pos';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useState, useEffect, useCallback, useMemo } from "react";
import { erp } from "@/api/erpClient";
import { useNavigate } from "@/lib/router";
import { formatXAF, formatAccountingXAF, formatDate } from "@/lib/formatters";
import PageHeader from "@/components/shared/PageHeader";
import DataTable from "@/components/shared/DataTable";
import ExpenseDialog from "@/components/treasury/ExpenseDialog";
import TransferDialog from "@/components/treasury/TransferDialog";
import TreasuryAccountDialog from "@/components/treasury/TreasuryAccountDialog";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { Button } from "@/components/ui/button";
import { Plus, ArrowLeftRight, Receipt, Wallet, Landmark, Smartphone, Coins, BarChart3, ChevronDown } from "lucide-react";

const TYPE_ICON = { cash: Wallet, bank: Landmark, mobile_money: Smartphone, petty_cash: Coins };
const TYPE_LABEL = { cash: "Cash", bank: "Bank", get mobile_money(){return ui("Mobile Money");}, get petty_cash(){return ui("Petty Cash");} };

export default function Treasury({dashboardBack}={}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const navigate = useNavigate();
  const phone = usePhoneLayout();
  const { isAdmin, isCashier, allowedModules, fullAccessModules } = useCurrentUser();
  const canOpenJournal = permitsWorkspace('/accounting',allowedModules) && (isAdmin || fullAccessModules?.includes('accounting'));
  const [accounts, setAccounts] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [period, setPeriod] = useState({from:'',to:''});
  const [loading, setLoading] = useState(true);
  const [error,setError] = useState('');
  const [periodValid,setPeriodValid] = useState(true);
  const [dialog, setDialog] = useState(null); // 'expense' | 'transfer' | 'account'

  const balanceOnly = Boolean(dashboardBack);
  const load = useCallback(() => {
    setLoading(true);setError('');
    Promise.all([
      readAll(erp.entities.TreasuryAccount,balanceOnly?{is_active:true}:{}),
      balanceOnly?[]:readAll(erp.entities.TreasuryTransaction,{},"-transaction_date"),
    ]).then(([a, t]) => { setAccounts(a); setTransactions(t); }).catch(e=>setError(e.message)).finally(() => setLoading(false));
  }, [balanceOnly]);

  useEffect(() => { load(); }, [load]);

  const canOperate = isAdmin || isCashier;
  const active = accounts.filter((a) => balanceOnly ? a.is_active === true : a.is_active !== false);
  const formatBalance = balanceOnly ? formatAccountingXAF : formatXAF;
  const totalFunds = active.reduce((s, a) => s + Number(a.balance || 0), 0);
  const visibleTransactions = useMemo(() => {
    if (!period.from && !period.to) return transactions;
    return transactions.filter(transaction => {
      const date = transaction.transaction_date?.slice(0,10);
      return date && (!period.from || date >= period.from) && (!period.to || date <= period.to);
    });
  }, [transactions, period]);
  const exportDates = [['From',period.from],['To',period.to]].filter(([,date]) => date);

  const managementActions = <>
    <Button variant="outline" onClick={() => navigate("/expenses")}><BarChart3 size={16} aria-hidden="true"/>{ui(" Expense Register")}</Button>
    {isAdmin && <Button variant="outline" onClick={() => setDialog("account")}><Plus size={16} aria-hidden="true"/>{ui(" New Account")}</Button>}
  </>;

  const txCols = [
    { key: "description", label: ui("Description"), render: (memo, row) => {
      const party = row.payee || row.counterparty_account_name || row.expense_account_name;
      return <span className="block break-words">
        {memo || party || ui('Not recorded')}
        {party && memo && !memo.toLowerCase().includes(party.toLowerCase()) &&
          <span className="block text-xs text-muted-foreground">{party}</span>}
      </span>;
    }},
    { key: "transaction_date", label: ui("Date"), render: (v) => formatDate(v) },
    { key: "reference", label: ui("Reference"), render: value => value || ui('Not recorded') },
    { key: "transaction_number", label: ui("Transaction number"), render: (v, row) => canOpenJournal && row.journal_id && ['daily_savings','capital_injection'].includes(row.source)
      ? <a className="font-medium text-primary underline" href={'/accounting/journals/'+encodeURIComponent(row.journal_id)}>{v}</a>
      : <span className="font-medium">{v}</span> },
    { key: "treasury_account_name", label: ui("Account") },
    {
      key: "transaction_type", label: ui("Type"), render: (v) => (
        <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
          v === "expense" ? "bg-red-100 text-red-700"
          : v === "transfer_in" ? "bg-green-100 text-green-700" : "bg-blue-100 text-blue-700"}`}>
          {(v || "").replace("_", " ")}
        </span>
      ),
    },
    { key: "source_document_number", label: ui("Source document") },
    { key: "amount", label: ui("Amount"), render: (v, t) => <span className={`font-semibold ${treasuryDirection(t.transaction_type)===1 ? "text-green-700" : treasuryDirection(t.transaction_type)===-1 ? "text-red-600" : ""}`}>{treasuryDirection(t.transaction_type)===1 ? "+" : treasuryDirection(t.transaction_type)===-1 ? "−" : ""}{formatXAF(v)}</span> },
  ];

  if (loading) return <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-primary rounded-full animate-spin" /></div>;

  if(error) return <p role="alert">{error}</p>;
  const balanceExport = <ReportExport report={{title:'Treasury account balances',notes:['Current account register balances. Use the cash flow report for dated posted-ledger reconciliation.'],sections:[{title:'Treasury accounts',columns:['Account','Type','GL account','Custodian',{label:'Balance',type:'money'}],rows:active.map(a=>[a.name,a.account_type,a.gl_account_number,a.custodian,Number(a.balance||0)]),totals:[['Total','','','',totalFunds]]}]}}/>;
  return (
    <div>
      <PageHeader back={{onClick:dashboardBack||(() => navigate("/accounting")),label:ui(dashboardBack?"Back":" Accounting")}}
        title={ui(balanceOnly?'Current active account balances':'Treasury & Petty Cash')}
        subtitle={ui("Total funds: {0}", formatBalance(totalFunds))}
        actions={balanceOnly ? <Button variant="outline" onClick={()=>navigate('/accounting/treasury')}>{ui('Treasury & Petty Cash')}</Button> :
          <div className="flex w-full flex-wrap items-start gap-2">
            {canOperate && <>
              <Button onClick={() => isCashier && !isAdmin ? navigate("/cashier?section=accounts&compose=transfer") : setDialog("transfer")}><ArrowLeftRight size={16} aria-hidden="true"/>{ui(" Transfer Funds")}</Button>
              <Button variant="outline" onClick={() => setDialog("expense")}><Receipt size={16} aria-hidden="true"/>{ui(" Small Operating Expense")}</Button>
            </>}
            {phone ? <details className="w-full"><summary className="cursor-pointer py-2.5 text-sm font-semibold text-slate-700">{ui('Actions')}</summary><div className="flex flex-wrap gap-2 pb-2">{managementActions}</div></details> : managementActions}
          </div>
        }
      />

      <div className="mb-3 grid min-w-0 gap-1 sm:mb-6 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
        {active.map((a) => {
          const Icon = TYPE_ICON[a.account_type] || Wallet;
          const lowFloat = a.account_type === "petty_cash" && a.float_limit > 0 && a.balance < a.float_limit * 0.25;
          if (phone) return <details key={a.id} className="group min-w-0 rounded-lg border bg-white">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
              <Icon size={17} aria-hidden="true" className="shrink-0 text-slate-600"/>
              <span className="min-w-0 flex-1 break-words text-sm font-semibold">{a.name}{lowFloat&&<span className="block text-xs text-amber-800">{ui('Low float')}</span>}</span>
              <strong className="max-w-[46%] break-words text-right text-sm tabular-nums">{formatBalance(a.balance)}</strong>
              <ChevronDown size={15} aria-hidden="true" className="shrink-0 text-slate-600 group-open:rotate-180"/>
            </summary>
            <p className="break-words border-t px-3 py-2 text-xs text-slate-700">
              {[ui(TYPE_LABEL[a.account_type]||a.account_type||''),[a.gl_account_number,a.gl_account_name].filter(Boolean).join(' · '),a.custodian].filter(Boolean).join(' · ')}
            </p>
          </details>;
          return (
            <div key={a.id} className="bg-white rounded-lg border border-slate-200 p-4">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2 text-slate-500 text-sm"><Icon size={16} /> {TYPE_LABEL[a.account_type]}</div>
                {lowFloat && <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">{ui("Low float")}</span>}
              </div>
              <p className="font-semibold text-slate-900">{a.name}</p>
              <p className="text-xl font-bold mt-1">{formatBalance(a.balance)}</p>
              <p className="text-xs text-slate-600 mt-1">{ui("GL ")}{a.gl_account_number} · {a.gl_account_name}{a.custodian ? ` · ${a.custodian}` : ""}</p>
            </div>
          );
        })}
        {active.length === 0 && (
          <div className="col-span-full text-center py-10 text-slate-400 bg-white rounded-lg border border-slate-200">{ui("No treasury accounts yet — create one to start")}</div>
        )}
      </div>

      {phone ? <details className="mb-4"><summary className="cursor-pointer py-2.5 text-sm font-semibold text-slate-700">{ui('Export report')}</summary>{balanceExport}</details> : <div className="mb-4">{balanceExport}</div>}
      {!balanceOnly&&<><h3 className="font-semibold text-slate-900 mb-3">{ui("Transactions")}</h3>
      <FinancePeriodControls phone={phone} period={period} valid={periodValid}>
      <AccountingPeriodPicker idPrefix="treasury-transactions" className="mb-3" allowOpen from={period.from} to={period.to} onChange={setPeriod} onValidityChange={setPeriodValid} />
      </FinancePeriodControls>
      <DataTable exportDisabled={!periodValid} exportPeriod={period} workbookSections={treasuryRegisterSections} exportTitle="Treasury transactions" columns={txCols} data={visibleTransactions}
        exportMetadata={exportDates.length ? exportDates : [['Period',ui('All dates')]]}
        searchFields={["description", "reference", "source_document_number", "transaction_number", "treasury_account_name", "payee", "counterparty_account_name", "expense_account_name"]} /></>}

      {dialog === "expense" && <ExpenseDialog accounts={active} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
      {dialog === "transfer" && <TransferDialog accounts={active} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
      {dialog === "account" && <TreasuryAccountDialog onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
    </div>
  );
}
