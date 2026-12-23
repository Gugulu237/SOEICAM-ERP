
/* localized-interface */
import { ui, uiMessage } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useState, useEffect, useRef, useCallback } from "react";
import { erp } from "@/api/erpClient";
import { useNavigate } from "@/lib/router";
import { formatAccountingXAF as formatXAF } from "@/lib/formatters";
import { validateJournal, round2 } from "@/lib/posting";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import PageHeader from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import JournalAccountPicker from "@/components/accounting/JournalAccountPicker";
import { readAll } from "@/lib/field-pos";
import { useToast } from "@/components/ui/use-toast";
import { Plus, Trash2 } from "lucide-react";

import {businessDate} from "@/lib/business-date";
import {journalFingerprint,canEditManualDraft} from '@/lib/journal-corrections';
import { balancingAmount } from "@/lib/journal-balancing";

const emptyLine = () => ({ account_id: "", account_number: "", account_name: "", description: "", debit: 0, credit: 0 });

export default function JournalEntryForm({embedded=false,onSaved,onCancel,draftJournal,draftLines=[],correctionJournal,correctionLines=[],onReviewCorrection}={}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const navigate = useNavigate();
  const phone=usePhoneLayout();
  useCurrentUser();
  const saveRef = useRef(false),loadSequence=useRef(0);
  const [loadingAccounts,setLoadingAccounts]=useState(true);
  const pickerTrigger = useRef(null);
  const requestKey = useRef(crypto.randomUUID()),pendingDraft=useRef(null);
  const [expectedFingerprint,setExpectedFingerprint]=useState(''),[saveError,setSaveError]=useState('');
  const editing=!!draftJournal,correcting=!!correctionJournal;
  const unresolved=editing&&!!saveError&&!!pendingDraft.current;
  const [autoBalance, setAutoBalance] = useState(true);
  const [headerAttempted,setHeaderAttempted]=useState(false);
  const dateInput=useRef(null),descriptionInput=useRef(null);
  const [loadError, setLoadError] = useState("");
  const { toast } = useToast();
  const [accounts, setAccounts] = useState([]);
  const [pickerLine, setPickerLine] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ entry_date: correcting?businessDate():draftJournal?.entry_date||businessDate(), description: correcting?('Correction of '+correctionJournal.journal_number+': '+(correctionJournal.description||'')).slice(0,1000):draftJournal?.description||"" });
  const [lines, setLines] = useState((editing?draftLines:correcting?correctionLines:[]).length?(editing?draftLines:correctionLines).map(line=>({...emptyLine(),account_id:line.account_id,account_number:line.account_number,account_name:line.account_name,description:line.description||'',debit:line.debit||0,credit:line.credit||0})):[emptyLine(), emptyLine()]);

  const loadAccounts=useCallback(async()=>{
    const sequence=++loadSequence.current;setLoadingAccounts(true);setLoadError("");
    try{const accs=await readAll(erp.entities.Account,{is_active:{$ne:false}},"account_number");
      if(sequence===loadSequence.current)setAccounts(accs.filter(a=>a.is_active!==false&&a.is_posting!==false&&a.allow_manual_journal!==false&&!a.is_control_account).sort((a,b)=>String(a.account_number||"").localeCompare(String(b.account_number||""),undefined,{numeric:true})));
    }catch(e){if(sequence===loadSequence.current)setLoadError(e.message);}
    finally{if(sequence===loadSequence.current)setLoadingAccounts(false);}
  },[]);
  useEffect(()=>{loadAccounts();return()=>{loadSequence.current++;};},[loadAccounts]);

  useEffect(()=>{let active=true;if(draftJournal||correctionJournal)journalFingerprint(draftJournal||correctionJournal,editing?draftLines:correctionLines).then(value=>{if(active)setExpectedFingerprint(value);}).catch(e=>{if(active)setSaveError(e.message);});return()=>{active=false;};},[draftJournal,correctionJournal]);

  const updateLine = (i, field, value) => {
    setLines((prev) => prev.map((l, idx) => {
      if (idx !== i) return l;
      if (field === "account_id") {
        const acc = accounts.find((a) => a.id === value);
        return { ...l, ...(autoBalance && value ? balancingAmount(prev, i) : null), account_id: value, account_number: acc?.account_number || "", account_name: acc?.name || "" };
      }
      return { ...l, [field]: value, ...((field === "debit" || field === "credit") && Number(value)>0 ? {[field === "debit" ? "credit" : "debit"]:0} : {}) };
    }));
  };

  const { errors, totalDebit, totalCredit } = validateJournal(lines);
  const balanced = errors.length === 0;
  const hasLines = lines.some(line=>line.account_id||line.debit||line.credit);
  const difference = round2(totalDebit-totalCredit);
  const missingDate=!form.entry_date,missingDescription=!form.description.trim();

  async function save(status) {
    if (saveRef.current||loadingAccounts||loadError||!accounts.length||(editing||correcting)&&!expectedFingerprint) return;
    if(editing&&!canEditManualDraft(draftJournal)){setSaveError(ui('Only an unposted manual draft can be edited.'));return;}
    setHeaderAttempted(true);
    if(missingDate||missingDescription){
      (missingDate?dateInput:descriptionInput).current?.focus();
      return;
    }
    if (status === "posted" && !balanced) { toast({ title: ui("Cannot post"), description: errors[0], variant: "destructive" }); return; }
    if(correcting){if(!balanced)return;onReviewCorrection?.({requestKey:requestKey.current,expectedFingerprint,description:form.description,lines:lines.map(line=>({...line})),correctionDate:form.entry_date});return;}
    saveRef.current = true;
    setSaving(true);
    try {
      const input = editing?(pendingDraft.current||{action:'updateDraft',journalId:draftJournal.id,requestKey:requestKey.current,expectedFingerprint,entryDate:form.entry_date,description:form.description,lines}):{
        requestKey: requestKey.current,
        entryDate: form.entry_date,
        description: form.description,
        sourceModule: "manual",
        sourceDocumentType: "manual_journal",
        lines,
        status,
      };
      if(editing)pendingDraft.current=input;
      const journal=await erp.accounting.saveJournal(input);pendingDraft.current=null;setSaveError('');
      toast({ title: status === "posted" ? ui("Journal posted") : ui("Draft saved"), description: journal.journal_number });
      if(onSaved)onSaved(journal);else navigate("/accounting?tab=journals");
    } catch (e) {
      setSaveError(e.message);
      toast({ title: ui("Error"), description: e.message, variant: "destructive" });
    } finally { saveRef.current = false; setSaving(false); }
  }

  return (
    <div data-sleek-journal-form={!embedded||undefined} data-mobile-inline-journal={embedded||undefined}>
      {!embedded&&<PageHeader title={ui(editing?'Edit draft journal':correcting?'Correct posted journal':"New Journal Entry")} subtitle={ui(correcting?'Review the replacement. Confirmation will post a linked reversal and corrected journal.':"Manual double-entry journal — debits must equal credits")} />}
      <div className="min-w-0 bg-white rounded-lg border border-slate-200 p-3 sm:p-6 space-y-4">
        {embedded&&<h2 className="text-base font-bold">{ui(editing?'Edit draft journal':correcting?'Review corrected journal':'New Journal Entry')}</h2>}{(editing||correcting)&&<p className="text-sm text-slate-600">{(draftJournal||correctionJournal).journal_number} · {ui(correcting?'The posted original stays unchanged. Review every replacement line before continuing.':'Changes affect this unposted draft only. Post it separately after saving.')}</p>}
        {loadingAccounts&&<p role="status" className="text-sm">{ui("Loading accounts...")}</p>}
        {loadError&&<div role="alert" className="space-y-2 text-sm text-red-700"><p>{uiMessage(loadError)}</p><Button type="button" variant="outline" onClick={loadAccounts}>{ui("Retry loading accounts")}</Button></div>}
        {!loadingAccounts&&!loadError&&!accounts.length&&<p role="status" className="text-sm">{ui("No active posting accounts are available for journals.")}</p>}
        <fieldset disabled={saving||loadingAccounts||!!loadError||!accounts.length||unresolved} className="min-w-0 space-y-4">
        <div className="grid gap-3 sm:grid-cols-[minmax(10rem,1fr)_2fr]">
          <label className="block min-w-0 space-y-1 text-sm font-medium">
            <span>{ui('Transaction Date')} *</span>
            <Input ref={dateInput} aria-label={ui('Transaction Date')} required type="date" value={form.entry_date}
              aria-invalid={headerAttempted&&missingDate||undefined} onChange={e=>setForm({...form,entry_date:e.target.value})}/>
            {headerAttempted&&missingDate&&<span role="alert" className="text-xs text-red-700">{ui('Select a valid journal date.')}</span>}
          </label>
          <label className="block min-w-0 space-y-1 text-sm font-medium">
            <span>{ui('Description')} *</span>
            <Input ref={descriptionInput} aria-label={ui('Description')} required maxLength={1000} value={form.description}
              aria-invalid={headerAttempted&&missingDescription||undefined} onChange={e=>setForm({...form,description:e.target.value})} placeholder={ui('e.g. Opening balance adjustment')}/>
            {headerAttempted&&missingDescription&&<span role="alert" className="text-xs text-red-700">{ui('Description required')}</span>}
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={autoBalance} onChange={e=>setAutoBalance(e.target.checked)}/>{ui("Auto-fill the balancing amount when selecting an empty account line")}</label>
        {phone?<div className="space-y-3">
          {lines.map((line,i)=><div key={i} className="space-y-3 rounded-lg border bg-slate-50/60 p-3">
            <div>
              <label htmlFor={'journal-line-account-'+i} className="mb-1 block text-xs font-medium">{ui('Account for line {0}',i+1)}</label>
              <Button id={'journal-line-account-'+i} type="button" variant="outline" className="min-h-11 w-full justify-start whitespace-normal text-left"
                aria-label={ui('Choose account for line {0}',i+1)} aria-haspopup="dialog" aria-expanded={pickerLine===i}
                onClick={event=>{pickerTrigger.current=event.currentTarget;setPickerLine(current=>current===i?null:i);}}>
                {line.account_id?[line.account_number,line.account_name].filter(Boolean).join(' · '):ui('Select account')}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {['debit','credit'].map(side=><label key={side} className="min-w-0 space-y-1 text-xs font-medium">
                <span>{ui(side==='debit'?'Debit':'Credit')}</span>
                <Input aria-label={ui(side==='debit'?'Debit line {0}':'Credit line {0}',i+1)} className="min-h-11 text-right tabular-nums" type="number" inputMode="decimal" min="0" step="0.01"
                  value={line[side]||''} onChange={e=>updateLine(i,side,e.target.value)}/>
              </label>)}
            </div>
            <details><summary className="cursor-pointer py-1 text-xs text-muted-foreground">{ui('Line description {0}',i+1)}</summary>
              <Input aria-label={ui('Line description {0}',i+1)} className="mt-1" value={line.description} onChange={e=>updateLine(i,'description',e.target.value)}/>
            </details>
            {(lines.length>2||line.account_id&&balancingAmount(lines,i))&&<div className="flex flex-wrap justify-end gap-2">
              {line.account_id&&balancingAmount(lines,i)&&<Button type="button" size="sm" variant="outline" onClick={()=>setLines(prev=>prev.map((l,n)=>n===i?{...l,...balancingAmount(prev,i)}:l))}>{ui('Fill balancing amount')}</Button>}
              {lines.length>2&&<Button type="button" size="sm" variant="ghost" onClick={()=>setLines(lines.filter((_,n)=>n!==i))}>{ui('Remove line {0}',i+1)}</Button>}
            </div>}
          </div>)}
          <Button type="button" variant="outline" className="min-h-11 w-full gap-2" onClick={()=>setLines([...lines,emptyLine()])}><Plus size={16}/>{ui('Add Line')}</Button>
          <dl className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3">
            <div><dt className="text-xs">{ui('Total debit')}</dt><dd className="font-semibold tabular-nums">{formatXAF(totalDebit)}</dd></div>
            <div><dt className="text-xs">{ui('Total credit')}</dt><dd className="font-semibold tabular-nums">{formatXAF(totalCredit)}</dd></div>
          </dl>
        </div>:<div className="overflow-x-auto">
          <table className="mobile-table-cards w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-slate-500">
                <th className="py-2 pr-2 w-[35%]">{ui("Account")}</th>
                <th className="py-2 pr-2">{ui("Line Description")}</th>
                <th className="py-2 pr-2 text-right w-32">{ui("Debit")}</th>
                <th className="py-2 pr-2 text-right w-32">{ui("Credit")}</th>
                <th className="py-2 w-10"></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, i) => (
                <tr key={i} className="border-b border-slate-100">
                  <td data-label={ui("Account")} className="py-2 pr-2">
                    <Button type="button" variant="outline" className="h-auto min-h-10 w-full justify-start whitespace-normal text-left" aria-label={ui("Choose account for line {0}",i+1)} aria-haspopup="dialog" aria-expanded={pickerLine===i} disabled={saving} onClick={event=>{pickerTrigger.current=event?.currentTarget || null;setPickerLine(current=>current===i?null:i);}}>
                      {line.account_id ? <span><span className="font-mono">{line.account_number}</span> · {line.account_name}</span> : <span className="text-slate-500">{ui("Select account")}</span>}
                    </Button>
                  </td>
                  <td data-label={ui("Line Description")} className="py-2 pr-2"><Input aria-label={ui("Line description {0}",i+1)} value={line.description} onChange={(e) => updateLine(i, "description", e.target.value)} /></td>
                  <td data-label={ui("Debit")} className="py-2 pr-2"><Input aria-label={ui("Debit line {0}",i+1)} type="number" inputMode="decimal" min="0" step="0.01" className="text-right" value={line.debit || ""} onChange={(e) => updateLine(i, "debit", e.target.value)} /></td>
                  <td data-label={ui("Credit")} className="py-2 pr-2"><Input aria-label={ui("Credit line {0}",i+1)} type="number" inputMode="decimal" min="0" step="0.01" className="text-right" value={line.credit || ""} onChange={(e) => updateLine(i, "credit", e.target.value)} /></td>
                  <td data-label={ui("Actions")} className="py-2">
                    {line.account_id && balancingAmount(lines,i) && <Button title={ui("Fill balancing amount")} variant="outline" size="sm" onClick={()=>setLines(prev=>prev.map((l,n)=>n===i?{...l,...balancingAmount(prev,i)}:l))}>{ui("Balance")}</Button>}
                    {lines.length > 2 && (
                      <Button aria-label={ui("Remove") + ": " + (i + 1)} variant="ghost" size="icon" onClick={() => setLines(lines.filter((_, idx) => idx !== i))}>
                        <Trash2 size={14} className="text-red-500" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td className="py-3" colSpan={2}>
                  <Button variant="outline" size="sm" onClick={() => setLines([...lines, emptyLine()])}>
                    <Plus size={14} className="mr-1" />{ui(" Add Line")}</Button>
                </td>
                <td className="py-3 pr-2 text-right"><span className="sm:hidden">{ui("Debit")}: </span>{formatXAF(totalDebit)}</td>
                <td className="py-3 pr-2 text-right"><span className="sm:hidden">{ui("Credit")}: </span>{formatXAF(totalCredit)}</td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>}

        {hasLines&&<p aria-live="polite" className={'text-sm font-medium '+(balanced?'text-green-700':'text-amber-800')}>
          {balanced ? ui('Balanced at {0}',formatXAF(totalDebit))
            : difference ? ui(difference>0?'Credits are short by {0}':'Debits are short by {0}',formatXAF(Math.abs(difference)))
            : uiMessage(errors[0])}
        </p>}

        </fieldset>
        {saveError&&<p role="alert" className="text-sm text-red-700">{uiMessage(saveError)}</p>}{unresolved&&<p className="text-xs text-slate-600">{ui('Retry to confirm the same draft edits, or cancel and reload the saved journal. Your current entries are kept.')}</p>}
        <div data-accounting-form-actions={!embedded||undefined} data-mobile-action-bar={!embedded||undefined} className={phone?'grid grid-cols-2 gap-2 [&_button]:min-h-12 [&_button:last-child]:col-span-2':'flex flex-wrap justify-end gap-2'}>
          <Button variant="outline" disabled={saving} onClick={() => onCancel?onCancel():navigate("/accounting?tab=journals")}>{ui("Cancel")}</Button>
          <Button variant="secondary" disabled={saving||loadingAccounts||!!loadError||!accounts.length||(editing||correcting)&&!expectedFingerprint||correcting&&!balanced} onClick={() => save("draft")}>{ui(editing?unresolved?'Retry draft edits':'Save draft changes':correcting?'Review correction':"Save as Draft")}</Button>
          {!editing&&!correcting&&<Button disabled={saving || loadingAccounts || !!loadError || !accounts.length || !balanced} onClick={() => save("posted")}>{ui("Post Journal")}</Button>}
        </div>
      </div>
      {pickerLine!==null && <JournalAccountPicker key={pickerLine} open returnFocusRef={pickerTrigger} accounts={accounts} selectedId={lines[pickerLine]?.account_id || ""} lineNumber={pickerLine+1} onOpenChange={open=>{if(!open)setPickerLine(null);}} onSelect={id=>{updateLine(pickerLine,"account_id",id);setPickerLine(null);}}/>}
    </div>
  );
}
