import ReportExport from '@/components/shared/ReportExport';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useMemo } from "react";
import { formatAccountingXAF } from "@/lib/formatters";
import { agingBucket } from "@/lib/ar-ap";
import { businessDate } from '@/lib/business-date';

const BUCKETS = [
  ["current", "Current"],
  ["d1_30", "1–30 days"],
  ["d31_60", "31–60 days"],
  ["d61_90", "61–90 days"],
  ["d90_plus", "90+ days"],
];

// docs: [{ party_name, due_date, balance }] — open documents only
export default function AgingTable({ docs, title="Aging report", metadata=[], notes=[], period, exportDisabled=false, asOf=businessDate() }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const { rows, totals } = useMemo(() => {
    const byParty = new Map();
    const totals = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
    for (const d of docs) {
      const bucket = agingBucket(d.due_date,asOf);
      const row = byParty.get(d.party_name) || { party: d.party_name, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };
      byParty.set(d.party_name,row);
      row[bucket] += Number(d.balance);
      row.total += Number(d.balance);
      totals[bucket] += Number(d.balance);
      totals.total += Number(d.balance);
    }
    return { rows: [...byParty.values()].sort((a, b) => b.total - a.total), totals };
  }, [docs,asOf]);

  const summary = {title,filter:false,columns:[ui('Party'),...BUCKETS.map(([,label])=>({label:ui(label),type:'money'})),{label:ui('Total'),type:'money'}],rows:rows.map(r=>[r.party,...BUCKETS.map(([key])=>r[key]),r.total]),totals:[[ui('Totals'),...BUCKETS.map(([key])=>totals[key]),totals.total]]};
  const openDocuments = {title:ui('Open documents'),filter:true,columns:[ui('Party'),ui('Reference'),{label:ui('Document date'),type:'date'},{label:ui('Due date'),type:'date'},ui('Aging bucket'),{label:ui('Current balance'),type:'money'}],
    rows:docs.map(d=>[d.party_name,d.reference,d.document_date,d.due_date,ui(BUCKETS.find(([key])=>key===agingBucket(d.due_date,asOf))[1]),Number(d.balance)])};
  return (
    <div className="bg-white rounded-lg border border-slate-200 overflow-x-auto">
      <div className="p-4"><ReportExport disabled={exportDisabled} report={{title,period,workbookSections:[summary,openDocuments],metadata:[[ui('Due dates checked as of'),asOf],...metadata],notes,sections:[{title,columns:['Party',...BUCKETS.map(([,label])=>({label,type:'money'})),{label:'Total',type:'money'}],rows:rows.map(r=>[r.party,...BUCKETS.map(([key])=>r[key]),r.total]),totals:[['Totals',...BUCKETS.map(([key])=>totals[key]),totals.total]]}]}}/></div>
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-500">
            <th className="px-4 py-3">{ui("Party")}</th>
            {BUCKETS.map(([k, label]) => <th key={k} className="px-4 py-3 text-right">{label}</th>)}
            <th className="px-4 py-3 text-right">{ui("Total")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">{ui("Nothing outstanding")}</td></tr>}
          {rows.map((r) => (
            <tr key={r.party} className="border-b border-slate-100">
              <td className="px-4 py-3 font-medium">{r.party}</td>
              {BUCKETS.map(([k]) => (
                <td key={k} className={`px-4 py-3 text-right ${k === "d90_plus" && r[k] > 0 ? "text-red-600 font-medium" : ""}`}>
                  {r[k] ? formatAccountingXAF(r[k]) : ""}
                </td>
              ))}
              <td className="px-4 py-3 text-right font-bold">{formatAccountingXAF(r.total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-bold bg-slate-50">
            <td className="px-4 py-3">{ui("Totals")}</td>
            {BUCKETS.map(([k]) => <td key={k} className="px-4 py-3 text-right">{formatAccountingXAF(totals[k])}</td>)}
            <td className="px-4 py-3 text-right">{formatAccountingXAF(totals.total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
