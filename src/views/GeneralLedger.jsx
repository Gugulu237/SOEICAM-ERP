import ReportExport from '@/components/shared/ReportExport';
import {ledgerDocument} from '@/lib/journal-report-documents';

/* localized-interface */
import { ui, uiMessage } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useState, useEffect, useMemo } from "react";
import { erp } from "@/api/erpClient";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { readAll } from "@/lib/field-pos";
import { Link, useNavigate } from "@/lib/router";
import { formatAccountingXAF as formatXAF, formatDate } from "@/lib/formatters";
import { computeGeneralLedger } from '@/lib/statements';
import { ledgerStatuses } from '@/server/domain/journal-validation';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import {useAccountingReviewPeriod} from '@/hooks/useAccountingReviewPeriod';
import {accountingReportOrigin,accountingReturnPath,datedAccountingPath,journalReviewPath,canReviewJournal} from '@/lib/accounting-review-path';
import PageHeader from "@/components/shared/PageHeader";
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export default function GeneralLedger() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const navigate = useNavigate();
  const phone=usePhoneLayout();
  const viewer=useCurrentUser(),canOpenJournal=canReviewJournal(viewer);
  const {params,period,update}=useAccountingReviewPeriod();
  const origin=accountingReportOrigin(params,period,viewer.principalRole);
  const accountId=params.get('account')||'';
  const parent=accountingReturnPath(params.get('returnTo'),'');
  const ledgerPath=datedAccountingPath('/accounting/ledger',period,{account:accountId,returnTo:parent,review:origin.review});
  const backPath=parent || origin.path;
  const backLabel=parent.startsWith('/accounting/trial-balance')?'Trial Balance':parent.startsWith('/accounting/statements')?'Financial Statements':origin.label;
  const [accounts, setAccounts] = useState([]);
  const [journalsById, setJournalsById] = useState({});
  const [allLines, setAllLines] = useState([]);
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

  const account = accounts.find((a) => a.id === accountId);
  const journalNumber=line=>canOpenJournal ?
    <Link to={journalReviewPath(line.journal_id,ledgerPath)} className="inline-flex min-h-11 items-center break-all font-semibold text-primary underline">{line.journal.journal_number||line.journal_id}</Link> :
    <span>{line.journal.journal_number||line.journal_id}</span>;

  const { openingBalance, rows, closingBalance, reportError } = useMemo(() => {
    try { return {...computeGeneralLedger({account, accounts, journalsById, lines: allLines, fromDate, toDate}), reportError: ''}; }
    catch (cause) { return {openingBalance: 0, rows: [], closingBalance: 0, reportError: cause.message}; }
  }, [account, accounts, allLines, journalsById, fromDate, toDate]);

  if (loading) return <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-primary rounded-full animate-spin" /></div>;

  if (error) return <p role="alert">{error}</p>;

  return (
    <div>
      <PageHeader
        title={ui("General Ledger")}
        subtitle={ui("Account transaction ledger with running balance — drill down to journals")}
        back={{onClick:()=>navigate(backPath),label:ui(backLabel)}}
        actions={<ReportExport disabled={!periodValid || !account || !!reportError} report={ledgerDocument(account,fromDate,toDate,openingBalance,rows,closingBalance)}/>}
      />

      <div className="bg-white rounded-lg border border-slate-200 p-4 mb-6 grid grid-cols-1 md:grid-cols-[minmax(12rem,1fr)_2fr] gap-4">
        <div>
          <Label>{ui("Account")}</Label>
          <Select value={accountId} onValueChange={id=>update({account:id})}>
            <SelectTrigger><SelectValue placeholder={ui("Select account")} /></SelectTrigger>
            <SelectContent>
              {accounts.map((a) => (
                <SelectItem key={a.id} value={a.id}>{a.account_number} — {a.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <AccountingPeriodPicker from={fromDate} to={toDate} onChange={update} onValidityChange={setPeriodValid} idPrefix="ledger-period" />
      </div>

      {reportError ? <p role="alert">{uiMessage(reportError)}</p> : !account ? (
        <div className="text-center py-16 text-slate-500 bg-white rounded-lg border border-slate-200">{ui("Select an account to view its ledger")}</div>
      ) : (
        <div className="min-w-0 rounded-lg border border-slate-200 bg-white">
          {phone ? <div className="divide-y">
            <div className="flex flex-wrap justify-between gap-2 p-3 text-sm"><span>{ui('Opening before period')}</span><strong>{formatXAF(openingBalance)}</strong></div>
            {!rows.length&&<p className="p-3 text-sm">{ui('No posted transactions in this period')}</p>}
            {rows.map(line=><article key={line.id} className="min-w-0 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">{journalNumber(line)}<span>{formatDate(line.journal.entry_date)}</span></div>
              <p className="break-words">{line.description||line.journal.description}</p>
              <dl className="mt-2 grid grid-cols-2 gap-2">
                {[[line.debit>0?'Debit':'Credit',line.debit>0?line.debit:line.credit],['Running balance',line.running]].map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{ui(label)}</dt><dd className="break-words font-semibold">{formatXAF(value)}</dd></div>)}
              </dl>
            </article>)}
            <div className="flex flex-wrap justify-between gap-2 p-3 text-sm"><span>{ui('Closing balance')}</span><strong>{formatXAF(closingBalance)}</strong></div>
          </div>
          : <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-500">
                <th className="px-4 py-3">{ui("Date")}</th>
                <th className="px-4 py-3">{ui("Journal #")}</th>
                <th className="px-4 py-3">{ui("Description")}</th>
                <th className="px-4 py-3">{ui("Source")}</th>
                <th className="px-4 py-3 text-right">{ui("Debit")}</th>
                <th className="px-4 py-3 text-right">{ui("Credit")}</th>
                <th className="px-4 py-3 text-right">{ui("Balance")}</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-slate-100 bg-slate-50/50">
                <td className="px-4 py-3 font-medium text-slate-600" colSpan={6}>{ui("Opening balance (")}{formatDate(fromDate)})</td>
                <td className="px-4 py-3 text-right font-medium">{formatXAF(openingBalance)}</td>
              </tr>
              {rows.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">{ui("No posted transactions in this period")}</td></tr>
              )}
              {rows.map((l) => (
                <tr key={l.id} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="px-4 py-3">{formatDate(l.journal.entry_date)}</td>
                  <td className="px-4 py-3">{journalNumber(l)}</td>
                  <td className="px-4 py-3 text-slate-600">{l.description||l.journal.description}</td>
                  <td className="px-4 py-3 capitalize text-slate-500">{l.journal.source_module}</td>
                  <td className="px-4 py-3 text-right">{l.debit > 0 ? formatXAF(l.debit) : ""}</td>
                  <td className="px-4 py-3 text-right">{l.credit > 0 ? formatXAF(l.credit) : ""}</td>
                  <td className="px-4 py-3 text-right font-medium">{formatXAF(l.running)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-bold bg-slate-50">
                <td className="px-4 py-3" colSpan={6}>{ui("Closing balance (")}{formatDate(toDate)})</td>
                <td className="px-4 py-3 text-right">{formatXAF(closingBalance)}</td>
              </tr>
            </tfoot>
          </table></div>}
        </div>
      )}
    </div>
  );
}
