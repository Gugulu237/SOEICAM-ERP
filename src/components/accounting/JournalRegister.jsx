import AccountingIntegrityCheck from './AccountingIntegrityCheck';
import ReportExport from '@/components/shared/ReportExport';
import { journalRegisterDocument } from '@/lib/journal-report-documents';

/* localized-interface */
import {invalidateERPReads} from "@/api/erpClient";
import { ui,uiMessage } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import React, { useEffect, useState, useRef, useMemo } from "react";
import { useNavigate, useSearchParams } from "@/lib/router";
import {journalReviewPath} from '@/lib/accounting-review-path';
import { useToast } from "@/components/ui/use-toast";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { Button } from "@/components/ui/button";
import { journalFiltersFromParams, journalRegisterParams, journalFilterDefaults, loadJournalPage, loadJournalReport, loadJournalSources, loadJournalExport, loadJournalExportLines, exportJournalsCsv } from "@/lib/journal-register";
import { loadAccountBalances, ledgerTotals } from "@/lib/account-balances";
import JournalReversalDialog from "./JournalReversalDialog";
import { erp } from "@/api/erpClient";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { postDraft } from "@/lib/posting";
import JournalStats from "@/components/accounting/JournalStats";
import JournalFilters from "@/components/accounting/JournalFilters";
import JournalTable from "@/components/accounting/JournalTable";
import JournalActivityFeed from "@/components/accounting/JournalActivityFeed";
import JournalEntryForm from '@/views/JournalEntryForm';

export default function JournalRegister({readOnly=false}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const navigate = useNavigate();
  const phone=usePhoneLayout();
  const { toast } = useToast();
  const { user, isAdmin } = useCurrentUser();
  const [params,setParams] = useSearchParams();
  const search = params.toString();
  const filters = useMemo(()=>journalFiltersFromParams(new URLSearchParams(search)),[search]);
  const returnTo = '/accounting?'+journalRegisterParams(params,filters);
  const [pendingTerm, setTerm] = useState(null);
  const term = pendingTerm ?? filters.q;
  const [periodReset,setPeriodReset]=useState(0);
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error,setError] = useState(''),[sourceError,setSourceError]=useState(''),[ledgerError,setLedgerError]=useState('');
  const sequence=useRef(0),moreFlight=useRef(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [periodValid,setPeriodValid]=useState(true);
  const [working, setWorking] = useState(false);
  const [reverseTarget,setReverseTarget]=useState(null);
  const [deleteTarget,setDeleteTarget]=useState(null),[deleteReason,setDeleteReason]=useState(""),[deleteNumber,setDeleteNumber]=useState(""),[deleteError,setDeleteError]=useState("");
  const deleteFlight=useRef(false);
  const [report, setReport] = useState(null);
  const [loadedFilters, setLoadedFilters] = useState(null);
  const [moreError, setMoreError] = useState('');
  const [ledger, setLedger] = useState(null);
  const [sources, setSources] = useState([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [composing,setComposing]=useState(false);

  useEffect(() => {
    let active=true;setSourceError("");loadJournalSources().then(v=>{if(active)setSources(v);}).catch(e=>{if(active)setSourceError(e.message);});return()=>{active=false;};
  }, [refreshKey]);

  // Ledger integrity comes from the posted journal lines, not the journal
  // headers â€” a header can look balanced while its lines are one-sided.
  useEffect(() => {
    let active=true;setLedger(null);setLedgerError("");loadAccountBalances().then(balances=>{if(active)setLedger(ledgerTotals(balances));}).catch(e=>{if(active)setLedgerError(e.message);});return()=>{active=false;};
  }, [refreshKey]);

  // Keep the restored search until the user types a replacement.
  useEffect(() => {
    if (pendingTerm === null) return;
    const timer = setTimeout(() => {
      setParams(current => journalRegisterParams(current,{...journalFiltersFromParams(current),q:pendingTerm}),{replace:true,preventScrollReset:true});
      setTerm(null);
    }, 400);
    return () => clearTimeout(timer);
  }, [pendingTerm, setParams]);

  useEffect(() => {
    let alive = true;sequence.current++;moreFlight.current=false;setLoadingMore(false);
    setLoading(true);setError('');setMoreError('');
    Promise.all([loadJournalPage(filters), loadJournalReport(filters)])
      .then(([page, rep]) => {
        if (!alive) return;
        setRows(page.items);
        setCursor(page.next_cursor || null);
        setHasMore(!!page.has_more);
        setReport(rep);setLoadedFilters(filters);
      })
      .catch(e=>{if(alive)setError(e.message);})
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [filters, refreshKey]);

  const applyFilters = (next) => {
    setParams(current=>journalRegisterParams(current,next),{replace:true,preventScrollReset:true});
  };

  const refresh = () => {invalidateERPReads();setRefreshKey((k) => k + 1);};

  async function loadMore() {
    if (!cursor||moreFlight.current) return;
    const requestSequence=sequence.current;moreFlight.current=true;setLoadingMore(true);setMoreError('');
    try {
      const page = await loadJournalPage(filters, cursor);
      if(requestSequence!==sequence.current)return;
      setRows(prev=>[...new Map([...prev,...page.items].map(row=>[row.id,row])).values()]);
      setCursor(page.next_cursor || null);
      setHasMore(!!page.has_more);
    } catch(e){if(requestSequence===sequence.current)setMoreError(e.message);} finally {
      if(requestSequence===sequence.current){moreFlight.current=false;setLoadingMore(false);}
    }
  }

  async function handlePost(journal) {
    setWorking(true);
    try {
      await postDraft(journal, user?.id || "");
      toast({ title: ui("Journal posted"), description: ui("{0} is now in the ledger", journal.journal_number) });
      refresh();
    } catch (e) {
      toast({ title: ui("Error"), description: e.message, variant: "destructive" });
    } finally {
      setWorking(false);
    }
  }

  function handleReverse(journal){setReverseTarget(journal);}

  async function handleDelete(e) {
    e.preventDefault();if(deleteFlight.current||!deleteTarget||deleteNumber!==deleteTarget.journal_number)return;
    deleteFlight.current=true;setWorking(true);setDeleteError("");
    try{await erp.accounting.saveJournal({action:"deleteDraft",journalId:deleteTarget.id,reason:deleteReason});setDeleteTarget(null);refresh();toast({title:ui("Draft journal deleted")});}
    catch(e){setDeleteError(e.message);}finally{deleteFlight.current=false;setWorking(false);}
  }

  async function handleExport() {
    if(exportDisabled)return;
    setExporting(true);
    try {
      const count = await exportJournalsCsv(filters);
      toast({ title: ui("Register exported"), description: ui("{0} journal{1} written to CSV", count, count === 1 ? "" : "s") });
    } catch (e) {
      toast({ title: ui("Export failed"), description: e.message, variant: "destructive" });
    } finally {
      setExporting(false);
    }
  }

  const hasActiveFilters = !!(filters.q || filters.from || filters.to || filters.status !== "all" || filters.source !== "all" || filters.order !== "newest");

  const resultsReady=loadedFilters===filters && !loading && !error && term===filters.q && periodValid;
  const exportDisabled=!resultsReady || working;
  function clearFilters(){
    setTerm(null);
    applyFilters(journalFilterDefaults);
    setPeriodReset(n=>n+1);
    setPeriodValid(true);
  }
  const journalExport=(<div className="mb-4"><ReportExport disabled={exportDisabled} getReport={async format=>{
      const entries=await loadJournalExport(filters);
      const lines=format==='xlsx'?await loadJournalExportLines(entries):undefined;
      return journalRegisterDocument(filters,entries,lines);
    }}/></div>);

  if(composing && !readOnly)return <JournalEntryForm embedded onSaved={()=>{setComposing(false);refresh();}} onCancel={()=>setComposing(false)}/>;

  return (
    <div data-sleek-journal-register>
      <JournalReversalDialog journal={reverseTarget} onClose={()=>setReverseTarget(null)} onReversed={rev=>{toast({title:ui("Journal reversed"),description:ui("Reversal {0} posted",rev.journal_number)});refresh();}}/>
      <Dialog open={!!deleteTarget} onOpenChange={open=>{if(!open&&!deleteFlight.current)setDeleteTarget(null);}}><DialogContent>
        <DialogHeader><DialogTitle>{ui("Delete draft journal")}</DialogTitle><DialogDescription>{ui("This removes an unposted draft and its lines. An audit record is retained. Posted journals must be reversed.")}</DialogDescription></DialogHeader>
        <form onSubmit={handleDelete} className="space-y-4">
          <p className="font-semibold">{deleteTarget?.journal_number}</p>
          <label className="block space-y-1 text-sm"><span>{ui("Reason for deletion")}</span><Textarea required minLength={3} maxLength={1000} disabled={working} value={deleteReason} onChange={e=>setDeleteReason(e.target.value)}/></label>
          <label className="block space-y-1 text-sm"><span>{ui("Type the journal number to confirm")}</span><Input required disabled={working} value={deleteNumber} onChange={e=>setDeleteNumber(e.target.value)}/></label>
          {deleteError&&<p role="alert" className="text-sm text-red-700">{uiMessage(deleteError)}</p>}
          <DialogFooter><Button type="button" variant="outline" disabled={working} onClick={()=>setDeleteTarget(null)}>{ui("Cancel")}</Button><Button type="submit" variant="destructive" disabled={working||deleteReason.trim().length<3||deleteNumber!==deleteTarget?.journal_number}>{ui("Delete draft journal")}</Button></DialogFooter>
        </form>
      </DialogContent></Dialog>
      <JournalFilters term={term} onTermChange={setTerm} filters={filters} onChange={applyFilters} sources={sources}
        periodReset={periodReset} onPeriodValidityChange={setPeriodValid} onClear={clearFilters} showClear={hasActiveFilters || !!term || !periodValid}
        onNew={readOnly?undefined:()=>phone?setComposing(true):navigate('/accounting/journals/new')}/>
      <JournalStats report={resultsReady?report:null} ledger={ledger} error={ledgerError}/>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{ui('Journal entries')}</h2>
        <Button type="button" variant="outline" size="sm" disabled={loading} onClick={refresh}>{ui(error||ledgerError||sourceError?'Retry journal loading':'Refresh journals')}</Button>
      </div>
      {[error,ledgerError,sourceError].filter(Boolean).map((message,i)=><p key={i} role="alert" className="mb-2 text-sm text-red-700">{uiMessage(message)}</p>)}
      {error || !periodValid ? null : !resultsReady ? (
        <p role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">{ui('Loading journals…')}</p>
      ) : (
        <>
          <JournalTable
            rows={rows}
            journalHref={journal=>journalReviewPath(journal.id,returnTo)}
            onOpen={journal=>navigate(journalReviewPath(journal.id,returnTo))}
            onEdit={readOnly?undefined:journal=>navigate(journalReviewPath(journal.id,returnTo)+'&edit=1')}
            onCorrect={isAdmin&&!readOnly?journal=>navigate(journalReviewPath(journal.id,returnTo)+'&correct=1'):undefined}
            onPost={readOnly?undefined:handlePost}
            onDelete={journal=>{setDeleteReason("");setDeleteNumber("");setDeleteError("");setDeleteTarget(journal);}}
            onReverse={handleReverse}
            canReverse={isAdmin&&!readOnly}
            working={working}
          />
          <div className="mt-3 flex items-center justify-between text-sm text-slate-500">
            <span>{rows.length}{ui(" of ")}{report.total}{ui(" journals shown")}</span>
            {moreError&&<p role="alert" className="text-red-700">{uiMessage(moreError)}</p>}
            {hasMore && (
              <Button variant="outline" disabled={loadingMore} onClick={loadMore}>
                {loadingMore ? ui("Loadingâ€¦") : ui("Load more")}
              </Button>
            )}
          </div>
        </>
      )}

      <details className="mt-4 rounded-xl border bg-white p-3">
        <summary className="cursor-pointer py-2 text-sm font-semibold">{ui('Journal controls & export')}</summary>
        <div className="mt-3 space-y-3">
          <Button variant="outline" disabled={exporting||exportDisabled} onClick={handleExport}>{ui('Export CSV')}</Button>
          {journalExport}
          {isAdmin&&!readOnly&&<AccountingIntegrityCheck returnTo={returnTo} onCorrected={refresh}/>}
          <JournalActivityFeed key={[filters.from,filters.to,refreshKey].join('|')} from={filters.from} to={filters.to} returnTo={returnTo}/>
        </div>
      </details>

    </div>
  );
}
