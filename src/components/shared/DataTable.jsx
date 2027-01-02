import { usePhoneLayout } from '@/hooks/usePhoneLayout';
import ReportExport from '@/components/shared/ReportExport';
import { tableReport } from '@/lib/report-models';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useMemo, useState } from "react";
import { usePageState } from '@/lib/navigation-context';
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Search, ChevronLeft, ChevronRight, SlidersHorizontal, ArrowUp, ArrowDown } from "lucide-react";

export default function DataTable({ columns, data, searchFields = [], pageSize = 15, onRowClick, mobileRow, emptyMessage = ui("No records found"), stateKey, defaultSort, exportTitle, exportColumns, exportMetadata = [], exportNotes = [], exportDisabled = false, exportPeriod, workbookSections }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
  const phone = usePhoneLayout();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsId = React.useId();

  const [view, setView] = usePageState('table:' + (stateKey || columns.map(column => column.key).join('|')), { search: '', page: 0, sortCol: defaultSort?.column || null, sortDir: defaultSort?.direction || 'asc' });
  const { search, page, sortCol, sortDir } = view;
  const setSearch = search => setView(previous => ({ ...previous, search, page: 0 }));

  const filtered = useMemo(() => {
    let result = data || [];
    if (search && searchFields.length) {
      const lower = search.toLowerCase();
      result = result.filter(row => searchFields.some(f => String(row[f] || "").toLowerCase().includes(lower)));
    }
    if (sortCol) {
      const column = columns.find(column => column.key === sortCol);
      result = [...result].sort((a, b) => {
        const av = column?.sortValue ? column.sortValue(a) : a[sortCol] ?? "";
        const bv = column?.sortValue ? column.sortValue(b) : b[sortCol] ?? "";
        const cmp = typeof av === "number" ? av - bv : String(av).localeCompare(String(bv));
        return sortDir === "asc" ? cmp : -cmp;
      });
    }
    return result;
  }, [data, search, sortCol, sortDir, searchFields, columns]);

  const totalPages = Math.ceil(filtered.length / pageSize);
  const currentPage = Math.min(Math.max(0, page), Math.max(0, totalPages - 1));
  const paged = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  const handleSort = (key) => {
    setView(previous => ({ ...previous, sortCol: key, sortDir: previous.sortCol === key && previous.sortDir === 'asc' ? 'desc' : 'asc' }));
  };

  const primary = columns.find(col => ["business_name", "full_name", "recipe_name", "product_name", "customer_name", "employee_name", "supplier_name", "name", "title", "document_number", "invoice_number", "order_number", "account_name"].includes(col.key)) || columns.find(col => col.label && !["actions", "selected"].includes(col.key)) || columns[0];
  const cell = (col, row) => col.render ? col.render(row[col.key], row) : row[col.key];
  const sortableColumns = columns.filter(column => column.sortable !== false && column.label);
  const hasOptions = phone && (sortableColumns.length > 0 || Boolean(exportTitle));
  const hasSearch = searchFields.length > 0;
  const exportButton = exportTitle && <ReportExport disabled={exportDisabled} getReport={() => ({
    ...tableReport(exportTitle, exportColumns || columns, filtered, [...exportMetadata, ["Search", search || "All records"], ["Sort", sortCol ? `${sortCol} (${sortDir})` : "Default"], ["Records", filtered.length]], exportNotes),
    ...(exportPeriod && {period:exportPeriod}), ...(workbookSections && {workbookSections:workbookSections(filtered)}),
  })} />;
  return (
    <div className="min-w-0">
      {(hasSearch || hasOptions || (!phone && exportTitle)) && (
        <div className="mb-2 flex flex-wrap items-center gap-2 sm:mb-3">
          {hasSearch && <div className="relative min-w-0 flex-[1_1_6rem] sm:max-w-sm">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} />
            <Input aria-label={ui("Search records")} placeholder={ui("Search...")} value={search} onChange={e => setSearch(e.target.value)} className="h-11 bg-card pl-9 sm:h-9" />
          </div>}
          {hasOptions && <Button type="button" variant="outline" size="sm" aria-expanded={optionsOpen} aria-controls={optionsId} onClick={() => setOptionsOpen(open => !open)}>
            <SlidersHorizontal aria-hidden="true" size={16} />
            {sortableColumns.length ? exportTitle ? ui('Sort / export') : ui('Sort') : ui('Export')}
          </Button>}
          {!phone && exportButton}
        </div>
      )}
      {hasOptions && <div id={optionsId} hidden={!optionsOpen} className="mb-3 space-y-2 rounded-lg border bg-muted p-2">
        {sortableColumns.length > 0 && <div className="flex min-w-0 items-center gap-2">
          <select aria-label={ui('Sort records')} value={sortCol || ''} className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-card px-3 text-sm" onChange={event => setView(previous => ({ ...previous, sortCol: event.target.value || null, page: 0 }))}>
            <option value="">{ui('Default order')}</option>
            {sortableColumns.map(column => <option key={column.key} value={column.key}>{column.label}</option>)}
          </select>
          <Button type="button" variant="outline" size="icon" disabled={!sortCol} aria-label={ui('Reverse sort order')} aria-describedby={sortCol ? optionsId + '-order' : undefined} onClick={() => setView(previous => ({ ...previous, sortDir: previous.sortDir === 'asc' ? 'desc' : 'asc' }))}>
            {sortDir === 'asc' ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
          </Button>
          {sortCol && <span id={optionsId + '-order'} className="sr-only" role="status">{sortDir === 'asc' ? ui('Ascending order') : ui('Descending order')}</span>}
        </div>}
        {exportButton}
      </div>}
      {phone ? <div data-phone-records className="space-y-2">
        {!paged.length && <p className="rounded-xl border bg-white p-6 text-center text-sm text-slate-500">{search?ui("No matching records. Clear your search to see all records."):emptyMessage}{search&&<Button variant="outline" className="ml-2 mt-2" onClick={()=>setSearch('')}>{ui("Clear search")}</Button>}</p>}
        {paged.map((row, index) => mobileRow ? <React.Fragment key={row.id || index}>{mobileRow(row, onRowClick ? () => onRowClick(row) : undefined)}</React.Fragment> : <MobileRecord key={row.id || index} row={row} index={index} primary={primary} columns={columns} cell={cell} onRowClick={onRowClick}/>)}
      </div> : <div className="max-w-full overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-muted border-b border-border">
              {columns.map(col => (
                <th
                  key={col.key}
                  scope="col"
                  aria-sort={col.sortable===false?undefined:sortCol===col.key?(sortDir==='asc'?'ascending':'descending'):'none'}
                  className={`px-4 py-3 text-left font-semibold text-slate-600 whitespace-nowrap ${col.sortable !== false ? "cursor-pointer hover:text-slate-900" : ""} ${col.className || ""}`}
                >
                  {col.sortable===false?col.label:<button type="button" onClick={()=>handleSort(col.key)}>{col.label}{sortCol===col.key&&<span aria-hidden="true">{sortDir==='asc'?' ↑':' ↓'}</span>}</button>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {paged.length === 0 ? (
              <tr><td colSpan={columns.length} className="px-4 py-12 text-center text-slate-400">{search?ui("No matching records. Clear your search to see all records."):emptyMessage}{search&&<Button variant="outline" className="ml-2" onClick={()=>setSearch('')}>{ui("Clear search")}</Button>}</td></tr>
            ) : paged.map((row, i) => (
              <tr
                key={row.id || i}
                onClick={() => onRowClick?.(row)}
                className={`border-b border-slate-100 last:border-0 ${onRowClick ? "cursor-pointer hover:bg-slate-50" : ""}`}
              >
                {columns.map(col => (
                  <td key={col.key} className={`px-4 py-3 ${col.className || ""}`}>
                    {col.render ? col.render(row[col.key], row) : row[col.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
      {totalPages > 1 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span role="status">{ui("{0} records",filtered.length)}</span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" aria-label={ui("Previous records")} disabled={currentPage === 0} onClick={() => setView(previous => ({ ...previous, page: currentPage - 1 }))}>
              <ChevronLeft size={14} />
            </Button>
            <span>{ui("Page ")}{currentPage + 1}{ui(" of ")}{totalPages}</span>
            <Button variant="outline" size="sm" aria-label={ui("Next records")} disabled={currentPage >= totalPages - 1} onClick={() => setView(previous => ({ ...previous, page: currentPage + 1 }))}>
              <ChevronRight size={14} />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// Compact phone register: keep the record and its key value visible, with the
// full set of report fields one tap away. Controls never move into the drawer.
function MobileRecord({row,index,primary,columns,cell,onRowClick}) {
  const secondary=columns.filter(col=>col!==primary || onRowClick && col.render);
  const valueColumn=secondary.find(col=>['total','amount','balance','net_amount','total_amount','quantity','quantity_on_hand'].includes(col.key));
  const statusColumn=secondary.find(col=>['status','payment_status','is_active'].includes(col.key));
  const actions=secondary.filter(col=>!col.label || ['actions','selected','select'].includes(col.key));
  const identifierColumn=secondary.find(col=>['document_number','invoice_number','bill_number','order_number','request_number','entry_number','journal_number','payment_number','reference','reference_number'].includes(col.key));
  const dateColumn=secondary.find(col=>['date','transaction_date','invoice_date','order_date','due_date','request_date','payment_date','entry_date'].includes(col.key));
  const summaryColumns=[identifierColumn,dateColumn,valueColumn,statusColumn].filter(col=>col&&!actions.includes(col));
  const details=secondary.filter(col=>!summaryColumns.includes(col)&&!actions.includes(col));
  const recordName=row[primary?.key] || ui('Record {0}',index+1);
  return <article data-phone-record className="min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3">
    <div className="flex min-w-0 items-start justify-between gap-3">
      <div className="min-w-0 flex-1 font-semibold text-slate-900">
        {onRowClick ? <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm" aria-label={ui('Open record {0}',recordName)} onClick={()=>onRowClick(row)}><span className="min-w-0 break-words">{recordName}</span><ChevronRight size={17} className="shrink-0 text-slate-400"/></button> : <div className="py-2 text-sm">{cell(primary,row)}</div>}
      </div>
    </div>
    {summaryColumns.length>0&&<dl className="mt-1 flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">{summaryColumns.map(col=><div key={col.key} className="min-w-0"><dt className="text-[11px] text-slate-500">{col.label}</dt><dd className="mt-0.5 break-words text-sm font-semibold tabular-nums text-slate-900">{cell(col,row)}</dd></div>)}</dl>}
    {details.length>0&&<details className="group mt-2 border-t border-slate-100"><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-slate-600 [&::-webkit-details-marker]:hidden">{ui('View details')}<ChevronRight size={16} className="transition-transform group-open:rotate-90"/></summary><dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 pb-2 min-[380px]:grid-cols-2">{details.map(col=><div key={col.key} className="min-w-0"><dt className="mb-1 text-xs text-slate-500">{col.label}</dt><dd className="min-w-0 break-words text-sm text-slate-900">{cell(col,row)}</dd></div>)}</dl></details>}
    {actions.length>0&&<dl className="mt-2 flex min-w-0 flex-wrap gap-2 border-t border-slate-100 pt-2">{actions.map(col=><div key={col.key} className="min-w-0"><dt className="sr-only">{col.label||ui('Actions')}</dt><dd className="min-w-0 break-words text-sm text-slate-900">{cell(col,row)}</dd></div>)}</dl>}
  </article>;
}
