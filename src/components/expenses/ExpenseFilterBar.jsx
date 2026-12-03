
/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Search, Download } from "lucide-react";
import { statusLabel } from "@/lib/formatters";
import { EXPENSE_CATEGORIES, PERIOD_PRESETS, presetRange } from "@/lib/expense-register";
import AccountingPeriodPicker from "@/components/accounting/AccountingPeriodPicker";

// Shared filter bar: period presets, custom dates, expense type and source account.
export default function ExpenseFilterBar({ filters, onChange, accounts = [], showAccount = true, onExport, onValidityChange, exportDisabled=false }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const label = "block text-xs font-medium text-slate-500 mb-1";
  const set = (patch) => onChange({ ...filters, ...patch });

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3 mb-4 flex flex-wrap items-end gap-3">
      <AccountingPeriodPicker className="w-full" from={filters.from} to={filters.to} allowOpen onValidityChange={onValidityChange}
        onChange={range => set({ ...range, preset:range.from || range.to ? "custom" : "all" })}>
        <details>
          <summary className="cursor-pointer py-2 text-sm text-muted-foreground">{ui("Quick periods")}</summary>
          <div className="flex flex-wrap gap-1">{PERIOD_PRESETS.filter(p => p.key !== "all").map(p => (
            <Button key={p.key} type="button" size="sm" variant={filters.preset === p.key ? "default" : "outline"}
              onClick={() => set({ preset:p.key, ...presetRange(p.key) })}>{p.label}</Button>
          ))}</div>
        </details>
      </AccountingPeriodPicker>

      <div>
        <label className={label}>{ui("Expense Type")}</label>
        <Select value={filters.category} onValueChange={v => set({ category: v })}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{ui("All types")}</SelectItem>
            {EXPENSE_CATEGORIES.map(c => <SelectItem key={c} value={c}>{statusLabel(c)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {showAccount && (
        <div>
          <label className={label}>{ui("Paid From")}</label>
          <Select value={filters.accountId} onValueChange={v => set({ accountId: v })}>
            <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{ui("All accounts")}</SelectItem>
              {accounts.map(a => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="flex-1 min-w-[200px]">
        <label className={label}>{ui("Search")}</label>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
          <Input className="pl-9" value={filters.search} onChange={e => set({ search: e.target.value })} placeholder={ui("Description, payee or reference")} />
        </div>
      </div>

      {onExport && (
        <Button variant="outline" disabled={exportDisabled} onClick={onExport}><Download size={14} className="mr-1" />{ui(" Export CSV")}</Button>
      )}
    </div>
  );
}
