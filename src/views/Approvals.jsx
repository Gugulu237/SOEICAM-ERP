
/* localized-messages */
import { sourceMessage, uiMessage } from '@/lib/i18n';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import ApprovalHistory from './ApprovalHistory';
import React, { useState, useEffect } from "react";
import { Navigate, useNavigate } from "@/lib/router";
import { formatDate, formatXAF } from "@/lib/formatters";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useToast } from "@/components/ui/use-toast";
import PageHeader from "@/components/shared/PageHeader";
import DataTable from "@/components/shared/DataTable";
import StatusBadge from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Check, X, Loader2, RefreshCw } from "lucide-react";
import RejectDialog from "@/components/approvals/RejectDialog";
import ProductionApprovalNotice from '@/components/manufacturing/ProductionApprovalNotice';
import { loadPendingApprovals, approveItem, rejectItem, canDecide, APPROVAL_TYPE_LABELS, APPROVAL_OWNER } from "@/lib/approvals";

export default function Approvals({ embedded = false, preview = false, onDecision }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const [tab,setTab]=useState('pending');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [productionCheck,setProductionCheck]=useState(null);
  const [typeFilter, setTypeFilter] = useState("all");
  const [rejectTarget, setRejectTarget] = useState(null);
  const navigate = useNavigate();
  const { user, employee, role, principalRole } = useCurrentUser();
  const actualGM=(principalRole||role)==='admin';
  const mayDecide=row=>canDecide(row._type,role) && !(row._type==='expense' && role!=='admin' && row.requester_id===employee?.id);
  const { toast } = useToast();

  const actor = { userId: user?.id, userName: user?.full_name || user?.email || "", role };

  async function loadPending() {
    setLoadError('');
    try { setItems(await loadPendingApprovals(role)); }
    catch (error) { setLoadError(error.message || sourceMessage("Could not load operational requests.")); }
    finally { setLoading(false); }
  }

  useEffect(() => { if (role && !preview && (embedded || !actualGM)) loadPending(); }, [role, actualGM, preview, embedded]);

  async function handleApprove(row) {
    if (busyId) return;
    setBusyId(row.id);setProductionCheck(null);
    try {
      const result=await approveItem(row, actor);
      if(result?.blocked){setProductionCheck({...result,orderId:row.id,reference:row._ref});return;}
      toast({ title: ui("Approved"), description: `${APPROVAL_TYPE_LABELS[row._type]} ${row._ref}` });
      await loadPending();
      onDecision?.();
    } catch (e) {
      toast({ title: ui("Could not approve"), description: e.message, variant: "destructive" });
    }
    finally {setBusyId(null);}
  }

  async function handleReject(reason) {
    const row = rejectTarget;
    setBusyId(row.id);
    try {
      await rejectItem(row, { ...actor, reason });
      toast({ title: ui("Rejected"), description: `${APPROVAL_TYPE_LABELS[row._type]} ${row._ref}` });
      setRejectTarget(null);
      await loadPending();
      onDecision?.();
    } catch (e) {
      toast({ title: ui("Could not reject"), description: e.message, variant: "destructive" });
    }
    setBusyId(null);
  }

  const counts = items.reduce((acc, i) => ({ ...acc, [i._type]: (acc[i._type] || 0) + 1 }), {});
  const visible = typeFilter === "all" ? items : items.filter(i => i._type === typeFilter);
  const canDecideAny = items.some(mayDecide);

  const decisionActions=row=>(
    <div className="flex flex-wrap justify-end gap-2" onClick={event=>event.stopPropagation()}>
      {mayDecide(row)?<>
        <Button size="sm" className="min-h-11" disabled={busyId===row.id} onClick={()=>handleApprove(row)}>
          {busyId===row.id?<Loader2 aria-label={ui('Loading...')} size={14} className="animate-spin"/>:<><Check size={14} className="mr-1"/>{ui(" Approve")}</>}
        </Button>
        <Button size="sm" className="min-h-11" variant="outline" disabled={busyId===row.id} onClick={()=>setRejectTarget(row)}>
          <X size={14} className="mr-1"/>{ui(" Reject")}
        </Button>
      </>:<span className="text-xs text-muted-foreground">{ui("Awaiting ")}{ui(APPROVAL_OWNER[row._type])}</span>}
    </div>
  );

  const cols = [
    { key: "_type", label: ui("Type"), render: v => <span className="font-medium text-slate-900">{APPROVAL_TYPE_LABELS[v] || v}</span> },
    { key: "_ref", label: ui("Reference") },
    { key: "_summary", label: ui("Details"), render: v => <span className="text-slate-500">{v || "—"}</span> },
    { key: "_amount", label: ui("Amount"), className: "text-right", render: v => (v ? formatXAF(v) : "—") },
    { key: "created_date", label: ui("Raised"), render: v => formatDate(v) },
    { key: "status", label: ui("Status"), render: v => <StatusBadge status={v} /> },
    {key:"actions", label:"", sortable:false, className:"text-right", render:(_,row)=>decisionActions(row)},
  ];

  const mobileApproval=(row,open)=>{
    const type=APPROVAL_TYPE_LABELS[row._type]||row._type;
    return <article className="min-w-0 rounded-xl border bg-card p-3">
      <button type="button" onClick={open} aria-label={ui('Open record {0}',row._ref||type)} className="flex min-h-11 w-full items-start justify-between gap-3 text-left">
        <span className="min-w-0">{row._ref&&<span className="block text-xs text-muted-foreground">{type}</span>}
          <strong className="block break-words text-base">{row._ref||type}</strong>
        </span><StatusBadge status={row.status}/>
      </button>
      {row._summary&&<p className="mt-1 break-words text-sm">{row._summary}</p>}
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        {row.created_date&&<span className="text-xs text-muted-foreground">{ui('Raised')} · {formatDate(row.created_date)}</span>}
        {row._amount!=null&&<strong className="break-words text-base tabular-nums"><span className="sr-only">{ui('Amount')} </span>{formatXAF(row._amount)}</strong>}
      </div>
      <div className="mt-2 border-t pt-2">{decisionActions(row)}</div>
    </article>;
  };

  if (!embedded && actualGM) return <Navigate to="/?section=approvals" replace />;
  if (preview) return <section className="rounded-2xl border bg-white p-6"><h2 className="text-xl font-semibold">{ui("Approvals")}</h2><p className="mt-2 text-sm text-slate-500">{ui("Open the live General Manager dashboard to review and decide approval requests.")}</p></section>;
  if (loading) return <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-primary rounded-full animate-spin" /></div>;

  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:flex"><Button className="h-auto min-h-11 whitespace-normal" aria-pressed={tab==='pending'} variant={tab==='pending'?'default':'outline'} onClick={()=>setTab('pending')}>{ui('Pending approvals')}</Button><Button className="h-auto min-h-11 whitespace-normal" aria-pressed={tab==='history'} variant={tab==='history'?'default':'outline'} onClick={()=>setTab('history')}>{ui('Approval history')}</Button></div>
      {tab==='history'?<ApprovalHistory embedded/>:<><PageHeader
        title={ui("Pending Approvals")}
        subtitle={ui("{0} item{1} awaiting a decision", items.length, items.length === 1 ? "" : "s")}
        actions={
          <Button variant="outline" onClick={loadPending}><RefreshCw size={16} className="mr-1" />{ui(" Refresh")}</Button>
        }
      />

      {loadError && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{uiMessage(loadError)}</p>}
      <ProductionApprovalNotice result={productionCheck} reference={productionCheck?.reference} onReview={()=>navigate(`/manufacturing/${productionCheck.orderId}`)}/>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{ui("All types (")}{items.length})</SelectItem>
            {Object.entries(APPROVAL_TYPE_LABELS)
              .filter(([key]) => counts[key])
              .map(([key, label]) => (
                <SelectItem key={key} value={key}>{label} ({counts[key]})</SelectItem>
              ))}
          </SelectContent>
        </Select>
        {!canDecideAny && items.length > 0 && (
          <p className="text-sm text-slate-500">{ui("These items are waiting for another approver — open one to see its detail.")}</p>
        )}
      </div>

      <DataTable
        columns={cols}
        mobileRow={mobileApproval}
        data={visible}
        searchFields={["_ref", "_summary", "_type"]}
        emptyMessage={ui("No pending approvals 🎉")}
        onRowClick={row => row._link && navigate(row._link)}
      />

      </>}
      <RejectDialog
        key={rejectTarget?.id || "none"}
        open={!!rejectTarget}
        onOpenChange={open => !open && setRejectTarget(null)}
        item={rejectTarget}
        onConfirm={handleReject}
        busy={busyId === rejectTarget?.id}
      />
    </div>
  );
}
