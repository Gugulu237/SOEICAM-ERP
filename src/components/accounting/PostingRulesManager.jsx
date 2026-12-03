
/* localized-interface */
import {recoveredPackagingChart,recoveredPackagingRule,validPostingRuleAccount} from '@/lib/posting-rule-types';
import {STOCK_COUNT_OFFSET_LABEL,STOCK_COUNT_OFFSET_RULE} from '@/lib/inventory-adjustment-treatment';
import {readAll} from '@/lib/field-pos';
import {Button} from '@/components/ui/button';
import { ui,uiMessage } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useState, useEffect } from "react";
import { erp } from "@/api/erpClient";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";

export default function PostingRulesManager() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const { isAdmin } = useCurrentUser();
  const { toast } = useToast();
  const [rules, setRules] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [recoveryAccountId, setRecoveryAccountId] = useState(null);
  const [loading, setLoading] = useState(true),[error,setError]=useState(""),[revision,setRevision]=useState(0);

  useEffect(() => {
    let active=true;setLoading(true);setError("");Promise.all([
      readAll(erp.entities.PostingRule),
      readAll(erp.entities.Account,{},"account_number"),
      isAdmin ? readAll(erp.entities.TreasuryAccount) : [],
    ]).then(([r, a, treasury]) => {
      if(!r.some(rule=>rule.rule_key===STOCK_COUNT_OFFSET_RULE))r.push({id:'pending-inventory-count-offset',rule_key:STOCK_COUNT_OFFSET_RULE,label:ui(STOCK_COUNT_OFFSET_LABEL),description:ui('Expense offset debited for physical count shortages and credited for surpluses.'),account_id:'',is_active:true,unsaved:true});
      if(!r.some(rule=>rule.rule_key==='supplier_prepayment'))r.push({id:'pending-supplier-prepayment',rule_key:'supplier_prepayment',label:ui('Supplier prepayments'),description:ui('Amounts paid to suppliers before goods are received'),account_id:'',is_active:true,unsaved:true});
      if(!active)return;if(!r.some(rule=>rule.rule_key==='marketing_degustation_expense'))r.push({id:'pending-degustation',rule_key:'marketing_degustation_expense',label:'Marketing · Dégustation',description:ui('Inventory cost of products given to customers'),account_id:'',is_active:true,unsaved:true});setRules(r.sort((x, y) => (x.rule_key || "").localeCompare(y.rule_key || "")));
      const recovery = recoveredPackagingChart(a, treasury);
      setRecoveryAccountId(recovery.valid ? recovery.account?.id : null);
      setAccounts(a.filter(account=>account.is_active===true || (recovery.valid && account.id===recovery.account?.id)).sort((x, y) => x.account_number.localeCompare(y.account_number)));
    }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};
  }, [revision, isAdmin]);

  async function updateRule(rule, accountId) {
    const acc = accounts.find((a) => a.id === accountId);
    if (!acc) return;
    try{setError("");const values={account_id:acc.id,account_number:acc.account_number,account_name:acc.name,is_active:true};
    const saved=rule.unsaved?await erp.entities.PostingRule.create({...values,rule_key:rule.rule_key,label:rule.label,description:rule.description}):await erp.entities.PostingRule.update(rule.id,values);
    setRules((prev)=>prev.map(r=>r.id===rule.id?{...r,...values,...saved,unsaved:false}:r));
    toast({ title: ui("Posting rule updated"), description: `${rule.label || rule.rule_key} → ${acc.account_number} ${acc.name}` });}catch(e){setError(e.message);}
  }

  if (loading) return <div className="py-10 text-center text-slate-400">{ui("Loading posting rules…")}</div>;

  return (
    <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
      {error&&<div role="alert" className="p-3 text-sm text-red-700">{uiMessage(error)} <Button type="button" variant="outline" onClick={()=>setRevision(r=>r+1)}>{ui("Retry")}</Button></div>}
      <table className="mobile-table-cards w-full text-sm">
        <thead>
          <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-500">
            <th className="px-4 py-3">{ui("Posting Rule")}</th>
            <th className="px-4 py-3">{ui("Description")}</th>
            <th className="px-4 py-3 w-[35%]">{ui("Mapped Account")}</th>
          </tr>
        </thead>
        <tbody>
          {rules.length === 0 && (
            <tr><td colSpan={3} className="px-4 py-10 text-center text-slate-400">{ui("No posting rules configured yet")}</td></tr>
          )}
          {rules.map((r) => (
            <tr key={r.id} className="border-b border-slate-100">
              <td data-label={ui("Posting Rule")} className="px-4 py-3 font-medium">{r.label || r.rule_key}</td>
              <td data-label={ui("Description")} className="px-4 py-3 text-slate-500">{r.description}</td>
              <td data-label={ui("Mapped Account")} className="px-4 py-3">
                {isAdmin && r.rule_key===recoveredPackagingRule && !recoveryAccountId ? (
                  <span>{ui('Review the Recovered Packaging subaccount under Inventory Assets in the chart of accounts.')}</span>
                ) : isAdmin ? (
                  <Select value={r.rule_key===recoveredPackagingRule && !r.is_active ? '' : r.account_id} onValueChange={(v) => updateRule(r, v)}>
                    <SelectTrigger aria-label={ui("Mapped Account") + ": " + (r.label || r.rule_key)}><SelectValue placeholder={ui("Select account")} /></SelectTrigger>
                    <SelectContent>
                      {accounts.filter(a=>r.rule_key===recoveredPackagingRule ? a.id===recoveryAccountId : validPostingRuleAccount(a,r.rule_key)).map((a) => (
                        <SelectItem key={a.id} value={a.id}>{a.account_number} — {a.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <span>{r.account_number} — {r.account_name}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-4 py-3 text-xs text-slate-500 bg-slate-50 border-t border-slate-200">{ui("Automatic postings from sales, purchases, production and payroll resolve their accounts through these rules — no account is hardcoded. Only the General Manager can change mappings.")}</p>
    </div>
  );
}
