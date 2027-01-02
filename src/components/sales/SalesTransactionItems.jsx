import React, { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ReportExport from '@/components/shared/ReportExport';
import { errorMessage, invokeFieldOps } from '@/lib/field-ops';
import { formatAccountingXAF as money, formatDate, formatQuantity } from '@/lib/formatters';
import { ui, uiMessage } from '@/lib/i18n';
import { saleItemsDocument } from '@/lib/sales-report-drilldown';

function ItemList({ items, verified }) {
  return <ul className="divide-y rounded-lg border bg-card">
    {items.map((item, index) => <li key={item.id || index} className="min-w-0 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <strong className="min-w-0 break-words text-sm">
          {item.product_name && item.product_name !== 'Unidentified product' ? item.product_name : ui('Unidentified product')}
        </strong>
        {verified && <span className="text-sm font-semibold tabular-nums">
          <span className="text-xs font-normal text-muted-foreground">{ui('Line total')} </span>{money(item.total)}
        </span>}
      </div>
      <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs tabular-nums">
        <div><dt className="inline text-muted-foreground">{ui('Quantity')} </dt>
          <dd className="inline">{item.quantity == null ? ui('Not recorded') : formatQuantity(item.quantity)}
            {item.unit && ' ' + item.unit}</dd></div>
        <div><dt className="inline text-muted-foreground">{ui(item.tax && item.discount_basis === 'including_tax' ? 'Unit price incl. VAT' :
          item.tax && item.discount_basis === 'excluding_tax' ? 'Unit price excl. VAT' : 'Unit price')} </dt>
          <dd className="inline">{item.unit_price == null ? ui('Not recorded') : money(item.unit_price)}</dd></div>
        {verified && item.discount !== 0 && <div><dt className="inline text-muted-foreground">{ui('Recorded discount')} </dt>
          <dd className="inline">{item.discount == null ? ui('Not recorded') : money(item.discount)}</dd></div>}
        {verified && item.tax !== 0 && <div><dt className="inline text-muted-foreground">{ui('Tax')} </dt>
          <dd className="inline">{money(item.tax)}</dd></div>}
      </dl>
    </li>)}
  </ul>;
}

export default function SalesTransactionItems({ transactionId, transactionSource, date, documentNumber, onBack, renderLinks }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    setResult(null);
    async function load() {
      try {
        const { data } = await invokeFieldOps({ action: 'companySales', transactionId, transactionSource, from: date, to: date });
        if (data?.error) throw new Error(data.error);
        if (active) setResult({ data });
      } catch (error) {
        if (active) setResult({ error: errorMessage(error) });
      }
    }
    load();
    return () => { active = false; };
  }, [transactionId, transactionSource, date, attempt]);

  const data = result?.data;
  const sale = data?.transaction?.id === transactionId ? data.transaction : null;
  const items = data?.items || [];
  const recorded = data?.recordedItems || [];
  const reasons = [...new Set((data?.issues || []).filter(issue => issue.blocking).map(issue => issue.reason))];
  return <section data-sales-transaction-items className="min-w-0 space-y-4 rounded-xl border bg-card p-3 sm:p-4">
    <header className="space-y-2">
      <Button type="button" variant="ghost" size="sm" aria-label={ui('Back to report')} onClick={onBack}>
        <ArrowLeft aria-hidden="true" size={16}/>{ui('Back to report')}
      </Button>
      <h2 className="break-words text-lg font-bold">{sale?.document_number || documentNumber}</h2>
      {sale && <p className="text-sm text-muted-foreground">{[sale.customer_name, formatDate(sale.date)].filter(Boolean).join(' · ')}</p>}
    </header>
    {!result && <p role="status">{ui('Loading sale items…')}</p>}
    {result?.error && <div role="alert" className="space-y-2"><p>{uiMessage(result.error)}</p>
      <Button type="button" variant="outline" onClick={() => setAttempt(value => value + 1)}>{ui('Retry')}</Button></div>}
    {result && !result.error && !sale && <p role="status">{ui('This posted sale could not be found.')}</p>}
    {sale && <>
      {data.unverified_vat_corrections > 0 && <p role="status" className="rounded-lg border bg-muted p-3 text-sm">
        {ui('The VAT correction needs review. These are the original posted amounts.')}
      </p>}
      <h3 className="font-semibold">{ui(sale.is_reversal ? 'Reversed items' : 'Items sold')}</h3>
      {items.length > 0 ? <ItemList items={items} verified/> : <div className="space-y-2">
        <p role="status" className="rounded-lg border bg-muted p-3 text-sm">
          {reasons.length ? reasons.map(reason => ui(reason)).join(' ') : ui('Saved product lines are unavailable for this document.')}
        </p>
        {recorded.length > 0 && <><h4 className="text-sm font-semibold">{ui('Saved items for review')}</h4>
          <ItemList items={recorded} verified={false}/></>}
      </div>}
      <dl className="ml-auto w-full max-w-md space-y-1 text-sm tabular-nums">
        {[['Revenue excluding tax', sale.subtotal], ['Tax', sale.tax]].map(([label, value]) =>
          <div key={label} className="flex justify-between gap-4"><dt className="text-muted-foreground">{ui(label)}</dt><dd>{money(value)}</dd></div>)}
        <div className="flex justify-between gap-4 border-t pt-2 font-bold"><dt>{ui('Transaction total')}</dt><dd>{money(sale.total)}</dd></div>
      </dl>
      {renderLinks?.(sale)}
      <ReportExport getReport={() => saleItemsDocument(data)}/>
    </>}
  </section>;
}
