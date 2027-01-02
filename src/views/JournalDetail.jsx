
/* localized-interface */
import { ui,uiMessage } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useState, useEffect, useCallback, useRef } from "react";
import {readAll} from "@/lib/field-pos";
import SavingsReceiptButton from "@/components/cashier/SavingsReceiptButton";
import { erp } from "@/api/erpClient";
import { useParams, useNavigate, useSearchParams, useBack, Link } from "@/lib/router";
import { formatAccountingXAF as formatXAF, formatDate, formatDateTime } from "@/lib/formatters";
import JournalEntryForm from './JournalEntryForm';
import {canEditManualDraft,journalSourcePath,journalSourceReference} from '@/lib/journal-corrections';
import {accountingReturnPath,journalReviewPath} from '@/lib/accounting-review-path';
import {canOpenFieldPath} from '@/lib/permissions';
import {permitsWorkspace} from '@/lib/workspace-navigation';
import JournalSourceRecord from '@/components/accounting/JournalSourceRecord';
import JournalReversalDialog from "@/components/accounting/JournalReversalDialog";
import {isManualJournal,canReverseManualJournal} from "@/lib/journal-reversal";
import { postDraft } from "@/lib/posting";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import PageHeader from "@/components/shared/PageHeader";
import ReportExport from "@/components/shared/ReportExport";
import {journalDetailDocument} from "@/lib/journal-report-documents";
import StatusBadge from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import {ArrowLeft} from 'lucide-react';

const sourceNames={TreasuryTransaction:'Treasury transaction',Payment:'Payment',Bill:'Supplier bill',Invoice:'Invoice',FieldSale:'Field sale',SalesOrder:'Sales order',PurchaseOrder:'Purchase order',ProductionOrder:'Production order',AssemblyBuild:'Assembly batch'};
const reportNames={'/accounting/ledger':'General Ledger','/accounting/trial-balance':'Trial Balance','/accounting/statements':'Financial Statements','/accounting/cash-flow':'Cash Flow & History'};

export default function JournalDetail() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const { id } = useParams();
  const navigate = useNavigate();
  const { isAdmin,role,principalRole,employee,allowedModules } = useCurrentUser();
  const [params]=useSearchParams();
  const returnPath=accountingReturnPath(params.get('returnTo'));
  const returnLabel=reportNames[returnPath.split('?')[0]] || (returnPath.includes('tab=journals')?'Journal Entries':'Accounting');
  const previous=useBack('/accounting?tab=journals');
  const goBack=params.has('returnTo')?()=>navigate(returnPath,{replace:true}):previous;
  const canWrite=isAdmin||['admin','cashier'].includes(role);
  const [editing,setEditing]=useState(false),[correcting,setCorrecting]=useState(false),[correction,setCorrection]=useState(null);
  const [reversing,setReversing]=useState(false);
  const { toast } = useToast();
  const [journal, setJournal] = useState(null);
  const [lines, setLines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false),[loadError,setLoadError]=useState("");
  const loadSequence=useRef(0),intentHandled=useRef(false);

  const load=useCallback(async()=>{
    const sequence=++loadSequence.current;setLoading(true);setLoadError("");
    try{
      const [j,l]=await Promise.all([erp.entities.JournalEntry.get(id),readAll(erp.entities.JournalLine,{journal_id:id},"id")]);
      if(sequence===loadSequence.current){setJournal(j);setLines(l);if(!intentHandled.current){intentHandled.current=true;setEditing(params.get('edit')==='1'&&canWrite&&canEditManualDraft(j));setCorrecting(params.get('correct')==='1'&&isAdmin&&canReverseManualJournal(j));}}
    }catch(e){if(sequence===loadSequence.current)setLoadError(e.message);}
    finally{if(sequence===loadSequence.current)setLoading(false);}
  },[id]);
  useEffect(()=>{intentHandled.current=false;load();return()=>{loadSequence.current++;};},[load]);

  async function handlePostDraft() {
    setWorking(true);
    try {
      await postDraft(journal);
      toast({ title: ui("Journal posted") });
      load();
    } catch (e) { toast({ title: ui("Error"), description: e.message, variant: "destructive" }); }
    finally { setWorking(false); }
  }

  if (loading) return <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-primary rounded-full animate-spin" /></div>;
  if(loadError)return <section className="space-y-3"><PageHeader title={ui("Journal Entry")} back={{onClick:goBack}}/><p role="alert" className="text-sm text-red-700">{uiMessage(loadError)}</p><Button type="button" onClick={load}>{ui("Retry loading journal")}</Button></section>;
  if (!journal) return <PageHeader title={ui("Journal not found")} back={{onClick:goBack}}/>;

  const sourcePath=journalSourcePath(journal);
  const sourceReference=journalSourceReference(journal);
  const showSupportingRecord=(!isManualJournal(journal) && journal.source_document_id) || sourceReference || journal.savings_receipt_uri;
  const viewerRole=principalRole || role || (isAdmin?'admin':null);
  const sourceLink=sourcePath && permitsWorkspace(sourcePath,allowedModules) &&
    (journal.source_document_type!=='FieldSale' || viewerRole==='admin') &&
    canOpenFieldPath(viewerRole,sourcePath,allowedModules,employee) ? sourcePath : '';
  const hasActions=(canWrite&&canEditManualDraft(journal)) || (canWrite&&journal.status==='draft'&&isManualJournal(journal)) || (isAdmin&&canReverseManualJournal(journal));
  if(editing||correcting)return <div className="space-y-4"><JournalEntryForm key={journal.id+':'+(correcting?'correct':'edit')} embedded draftJournal={editing?journal:undefined} draftLines={lines} correctionJournal={correcting?journal:undefined} correctionLines={lines} onReviewCorrection={setCorrection} onSaved={()=>{setEditing(false);load();}} onCancel={()=>{setEditing(false);setCorrecting(false);load();}}/>{correcting&&<JournalReversalDialog journal={correction?journal:null} correction={correction} onClose={()=>setCorrection(null)} onCorrected={result=>{setCorrection(null);setCorrecting(false);toast({title:ui('Journal corrected'),description:ui('Replacement {0} posted',result.replacement.journal_number)});load();}}/>}</div>;

  return (
    <div>
      {params.has('returnTo')&&<Link to={returnPath} replace className="mb-1 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary underline">
        <ArrowLeft size={15} aria-hidden="true"/>{ui('Back to {0}',ui(returnLabel))}
      </Link>}
      <PageHeader
        title={journal.journal_number || ui("Journal Entry")}
        subtitle={journal.description}
        back={params.has('returnTo')?undefined:{onClick:goBack,label:ui('Back')}}
        actions={
          <div className="flex max-w-full flex-wrap gap-2">
            <ReportExport disabled={working} formats={['xlsx']} getReport={()=>journalDetailDocument(journal,lines)}/>
            {hasActions&&<details className="rounded-lg border bg-white px-3">
              <summary className="cursor-pointer py-2.5 text-sm font-medium">{ui('Journal actions')}</summary>
              <div className="flex flex-wrap gap-2 pb-3">
            {canWrite&&canEditManualDraft(journal)&&<Button variant="outline" disabled={working} onClick={()=>setEditing(true)}>{ui("Edit draft")}</Button>}
            {canWrite&&journal.status === "draft" && isManualJournal(journal) && <Button disabled={working} onClick={handlePostDraft}>{ui("Post Journal")}</Button>}
            {canReverseManualJournal(journal)&&isAdmin&&<Button disabled={working} onClick={()=>setCorrecting(true)}>{ui("Correct journal")}</Button>}
            {canReverseManualJournal(journal) && isAdmin && (
              <Button variant="destructive" disabled={working} onClick={()=>setReversing(true)}>{ui("Reverse Journal")}</Button>
            )}
              </div></details>}
          </div>
        }
      />

      <JournalReversalDialog journal={reversing?journal:null} onClose={()=>setReversing(false)} onReversed={rev=>{toast({title:ui("Journal reversed"),description:ui("Reversal {0} posted",rev.journal_number)});load();}}/>
      {journal.corrected_by_journal&&<p className="mb-4 text-sm"><Link className="font-semibold text-primary underline" to={journalReviewPath(journal.corrected_by_journal,returnPath)}>{ui('Open corrected journal')}</Link></p>}{journal.correction_of&&<p className="mb-4 text-sm"><Link className="text-primary underline" to={journalReviewPath(journal.correction_of,returnPath)}>{ui('Original journal')}</Link></p>}
      <div className="bg-white rounded-lg border border-slate-200 p-3 sm:p-5 mb-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
        <div><p className="text-slate-500">{ui("Status")}</p><StatusBadge status={journal.reversed_by_journal ? "reversed" : journal.status} /></div>
        <div><p className="text-slate-500">{ui("Transaction Date")}</p><p className="font-medium">{formatDate(journal.entry_date)}</p></div>
        <div><p className="text-slate-500">{ui("Source Module")}</p><p className="font-medium capitalize">{journal.source_module || ui("manual")}</p></div>
        {journal.posted_at && <div><p className="text-slate-500">{ui("Posted At")}</p><p className="font-medium">{formatDateTime(journal.posted_at)}</p></div>}
        {journal.created_date&&<div><p className="text-slate-500">{ui('Recorded')}</p><p className="font-medium">{formatDateTime(journal.created_date)}</p></div>}
        {journal.posted_by&&<div className="min-w-0"><p className="text-slate-500">{ui('Posted by')}</p><p className="break-all font-medium">{journal.posted_by_name||journal.posted_by}</p></div>}
        {journal.reversed_by_journal && (
          <div><p className="text-slate-500">{ui("Reversed By")}</p>
            <Link to={journalReviewPath(journal.reversed_by_journal,returnPath)} className="font-medium text-primary underline">{ui("View reversal")}</Link>
          </div>
        )}
        {journal.reversal_of && (
          <div><p className="text-slate-500">{ui("Reversal Of")}</p>
            <Link to={journalReviewPath(journal.reversal_of,returnPath)} className="font-medium text-primary underline">{ui("Original journal")}</Link>
          </div>
        )}
      </div>

      {showSupportingRecord&&<section className="mb-4 space-y-2 rounded-lg border bg-white p-3 sm:p-5">
        <h2 className="text-sm font-semibold">{ui('Supporting document')}</h2>
        {sourceReference&&<p className="break-words text-sm"><span className="mr-2 text-muted-foreground">{ui('Source document reference')}</span><strong>{sourceReference}</strong></p>}
        {journal.source_document_id&&<div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
          <span>{ui(sourceNames[journal.source_document_type] || (journal.source_document_type||'').replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' '))}</span>
          <details className="min-w-0"><summary className="cursor-pointer text-xs text-muted-foreground">{ui('Source document ID')}</summary><p className="mt-1 break-all font-mono text-xs">{journal.source_document_id}</p></details>
        </div>}
        {sourceLink&&<Link to={sourceLink} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline">{ui('Open source document')}</Link>}
        <JournalSourceRecord key={[id,viewerRole,employee?.id,journal.source_document_id].join(':')} type={journal.source_document_type} id={journal.source_document_id}/>
        {journal.savings_receipt_uri&&<SavingsReceiptButton fileUri={journal.savings_receipt_uri}/>}
      </section>}
      <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
        <table className="mobile-table-cards w-full text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-500">
              <th className="px-4 py-3">{ui("Account")}</th>
              <th className="px-4 py-3">{ui("Description")}</th>
              <th className="px-4 py-3 text-right">{ui("Debit")}</th>
              <th className="px-4 py-3 text-right">{ui("Credit")}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-b border-slate-100">
                <td data-label={ui("Account")} className="px-4 py-3 font-medium break-words">{l.account_number} — {l.account_name}</td>
                <td data-label={ui("Description")} className="px-4 py-3 text-slate-600 break-words">{l.description}</td>
                <td data-label={ui("Debit")} className="px-4 py-3 text-right">{l.debit > 0 ? formatXAF(l.debit) : ""}</td>
                <td data-label={ui("Credit")} className="px-4 py-3 text-right">{l.credit > 0 ? formatXAF(l.credit) : ""}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-bold bg-slate-50">
              <td className="px-4 py-3" colSpan={2}>{ui("Totals")}</td>
              <td className="px-4 py-3 text-right">{formatXAF(journal.total_debit)}</td>
              <td className="px-4 py-3 text-right">{formatXAF(journal.total_credit)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
