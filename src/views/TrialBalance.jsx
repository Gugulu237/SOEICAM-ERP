import ReportExport from '@/components/shared/ReportExport';
import {trialDocument} from '@/lib/journal-report-documents';

/* localized-interface */
import { ui, uiMessage } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useState, useEffect, useMemo } from "react";
import { erp } from "@/api/erpClient";
import { readAll } from "@/lib/field-pos";
import { Link, useNavigate } from "@/lib/router";
import { formatAccountingXAF as formatXAF, formatDate } from "@/lib/formatters";
import { computeTrialBalance, trialBalanceFields } from '@/lib/statements';
import { ledgerStatuses } from '@/server/domain/journal-validation';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import {useAccountingReviewPeriod} from '@/hooks/useAccountingReviewPeriod';
import {accountingReportOrigin,datedAccountingPath} from '@/lib/accounting-review-path';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import PageHeader from "@/components/shared/PageHeader";
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';

export default function TrialBalance() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const navigate = useNavigate();
  const phone=usePhoneLayout();
  const [accounts, setAccounts] = useState([]);
  const [journalsById, setJournalsById] = useState({});
  const [allLines, setAllLines] = useState([]);
  const {params,period,update}=useAccountingReviewPeriod();
  const origin=accountingReportOrigin(params,period,useCurrentUser().principalRole);
  const trialPath=datedAccountingPath('/accounting/trial-balance',period,{review:origin.review});
  const ledgerPath=id=>datedAccountingPath('/accounting/ledger',period,{account:id,returnTo:trialPath});
  const {from: fromDate, to: toDate} = period;
  const [loading, setLoading] = useState(true);
  const [periodValid,setPeriodValid]=useState(true);
  const [error,setError] = useState('');

  useEffect(() => {
    Promise.all([
      readAll(erp.entities.Account,{},"account_number"),
      readAll(erp.entities.JournalEntry,{status:{$in:ledgerStatuses}},"-entry_date"),
      readAll(erp.entities.JournalLine,{},"-created_date"),
    ]).then(([accs, journals, lines]) => {
      setAccounts(accs.sort((a, b) => String(a.account_number || '').localeCompare(String(b.account_number || ''), undefined, {numeric:true})));
      setJournalsById(Object.fromEntries(journals.map((j) => [j.id, j])));
      setAllLines(lines);
    }).catch(e => setError(e.message || 'Could not load the report.')).finally(() => setLoading(false));
  }, []);

  const { rows, totals, reportError } = useMemo(() => {
    try { return {...computeTrialBalance({accounts, journalsById, lines: allLines, fromDate, toDate}), reportError: ''}; }
    catch (cause) { return {rows: [], totals: Object.fromEntries(trialBalanceFields.map(k => [k, 0])), reportError: cause.message}; }
  }, [accounts, allLines, journalsById, fromDate, toDate]);

  const balanced = totals.closingDebit === totals.closingCredit;

  if (loading) return <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-primary rounded-full animate-spin" /></div>;

  if (error) return <p role="alert">{error}</p>;

  return (
    <div>
      <PageHeader
        title={ui("Trial Balance")}
        subtitle={ui("Posted transactions from {0} to {1}", formatDate(fromDate), formatDate(toDate))}
        back={{onClick:()=>navigate(origin.path),label:ui(origin.label)}}
        actions={<ReportExport disabled={!periodValid || !!reportError} report={trialDocument(fromDate,toDate,rows,totals,trialBalanceFields)}/>}
      />

      <div className="bg-white rounded-lg border border-slate-200 p-4 mb-6 flex flex-wrap gap-4 items-end">
        <AccountingPeriodPicker from={fromDate} to={toDate} onChange={update} onValidityChange={setPeriodValid} idPrefix="trial-period" className="min-w-0 flex-1" />
        {!reportError && <div className={`px-3 py-2 rounded-md text-sm font-medium ${balanced ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>
          {balanced ? ui("✓ Total debits equal total credits") : ui("✗ Trial balance does not balance")}
        </div>}
      </div>

      {reportError ? <p role="alert">{uiMessage(reportError)}</p> : <div className="min-w-0 rounded-lg border border-slate-200 bg-white">
        {phone ? <div className="divide-y">
          {!rows.length&&<p className="p-3 text-sm">{ui('No posted transactions in this period')}</p>}
          {rows.map(row=><article key={row.id} className="p-3 text-sm">
            <Link to={ledgerPath(row.id)} className="inline-flex min-h-11 items-center gap-2 break-words font-semibold text-primary underline">{row.account_number} · {row.name}</Link>
            <dl className="grid grid-cols-2 gap-2">{[['Period Dr',row.periodDebit],['Period Cr',row.periodCredit]].map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{ui(label)}</dt><dd className="break-words">{formatXAF(value)}</dd></div>)}</dl>
            <details className="mt-2"><summary className="cursor-pointer py-2 text-xs">{ui('Opening balance')} / {ui('Closing balance')}</summary><dl className="grid grid-cols-2 gap-2">{[['Opening Dr',row.openingDebit],['Opening Cr',row.openingCredit],['Closing Dr',row.closingDebit],['Closing Cr',row.closingCredit]].map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{ui(label)}</dt><dd className="break-words">{formatXAF(value)}</dd></div>)}</dl></details>
          </article>)}
          <div className="p-3 text-sm"><h2 className="mb-2 font-semibold">{ui('Totals')}</h2><dl className="grid grid-cols-2 gap-2">{[['Opening Dr',totals.openingDebit],['Opening Cr',totals.openingCredit],['Period Dr',totals.periodDebit],['Period Cr',totals.periodCredit],['Closing Dr',totals.closingDebit],['Closing Cr',totals.closingCredit]].map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{ui(label)}</dt><dd className="break-words font-semibold">{formatXAF(value)}</dd></div>)}</dl></div>
        </div>
        : <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-500">
              <th className="px-3 py-3">{ui("Code")}</th>
              <th className="px-3 py-3">{ui("Account")}</th>
              <th className="px-3 py-3 text-right">{ui("Opening Dr")}</th>
              <th className="px-3 py-3 text-right">{ui("Opening Cr")}</th>
              <th className="px-3 py-3 text-right">{ui("Period Dr")}</th>
              <th className="px-3 py-3 text-right">{ui("Period Cr")}</th>
              <th className="px-3 py-3 text-right">{ui("Closing Dr")}</th>
              <th className="px-3 py-3 text-right">{ui("Closing Cr")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">{ui("No posted transactions in this period")}</td></tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                <td className="px-3 py-2 font-medium">{r.account_number}</td>
                <td className="px-3 py-2"><Link to={ledgerPath(r.id)} className="inline-flex min-h-11 items-center font-semibold text-primary underline">{r.name}</Link></td>
                <td className="px-3 py-2 text-right">{r.openingDebit ? formatXAF(r.openingDebit) : ""}</td>
                <td className="px-3 py-2 text-right">{r.openingCredit ? formatXAF(r.openingCredit) : ""}</td>
                <td className="px-3 py-2 text-right">{r.periodDebit ? formatXAF(r.periodDebit) : ""}</td>
                <td className="px-3 py-2 text-right">{r.periodCredit ? formatXAF(r.periodCredit) : ""}</td>
                <td className="px-3 py-2 text-right font-medium">{r.closingDebit ? formatXAF(r.closingDebit) : ""}</td>
                <td className="px-3 py-2 text-right font-medium">{r.closingCredit ? formatXAF(r.closingCredit) : ""}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-bold bg-slate-50">
              <td className="px-3 py-3" colSpan={2}>{ui("Totals")}</td>
              <td className="px-3 py-3 text-right">{formatXAF(totals.openingDebit)}</td>
              <td className="px-3 py-3 text-right">{formatXAF(totals.openingCredit)}</td>
              <td className="px-3 py-3 text-right">{formatXAF(totals.periodDebit)}</td>
              <td className="px-3 py-3 text-right">{formatXAF(totals.periodCredit)}</td>
              <td className="px-3 py-3 text-right">{formatXAF(totals.closingDebit)}</td>
              <td className="px-3 py-3 text-right">{formatXAF(totals.closingCredit)}</td>
            </tr>
          </tfoot>
        </table></div>}
      </div>}
    </div>
  );
}
