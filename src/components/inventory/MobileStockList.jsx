import React from 'react';
import { ChevronRight } from 'lucide-react';
import ProductThumb from '@/components/shared/ProductThumb';
import { inventoryDisplayName } from '@/lib/inventory-groups';
import { formatDate, formatQuantity, formatXAF } from '@/lib/formatters';
import { stockUnit } from '@/lib/item-units';
import { ui } from '@/lib/i18n';
import { stockExpirySummary } from '@/lib/stock-expiry-summary';
import { isPackagingItem } from '@/lib/inventory-packaging';
import { isAssemblyInventoryType } from '@/lib/item-types';

export function OnHandAmount({ item, quantities, phone = false }) {
  if (!quantities) return ui('Not available');
  // A catalogue item with no recorded balances has zero stock. An invalid
  // recorded balance makes the total unknown until the count is reconciled.
  const quantity = quantities.has(item.id) ? quantities.get(item.id) : 0;
  if (!Number.isFinite(quantity)) return ui('Not available');
  const code = stockUnit(item);
  const unit = phone && ['ea','each'].includes(code) ? (quantity === 1 ? 'unit' : 'units') : code;
  return <>{formatQuantity(quantity)} <span className="text-xs font-medium">{ui(unit)}</span></>;
}

export function MobileStockDetails({ item, balances = [] }) {
  if (item.inventory_type === 'service') return null;
  const finished = isAssemblyInventoryType(item.inventory_type);
  const packaging = isPackagingItem(item);
  const cost = Number(item.current_cost || item.purchase_price);
  const expiry = !packaging && stockExpirySummary(balances.filter(row => row.product_id === item.id)).get(item.id);
  return <>
    {!finished && cost > 0 && <p className="text-xs">{ui('Cost')}: <strong>{formatXAF(cost)}</strong></p>}
    {(packaging || finished || expiry?.date) && <div className="space-y-1 text-xs">
      {packaging ? ui('No expiry required') : expiry?.date
        ? <p className={expiry.expired ? 'font-semibold text-red-700' : undefined}>{ui(expiry.expired ? 'Expired' : 'Nearest recorded expiry')}: <time dateTime={expiry.date}>{formatDate(expiry.date)}</time></p>
        : ui(expiry ? 'Expiry unknown' : 'No current batch expiry')}
      {!packaging && finished && expiry?.date && (expiry.invalidDates > 0 || expiry.missingDates > 0) &&
        <p className="text-muted-foreground">{ui('Some batch expiry dates are unknown.')}</p>}
    </div>}
  </>;
}

export default function MobileStockList({ rows, quantities, expanded, onOpen, groupRows=true, showSizes=false }) {
  const groups = new Map();
  for (const row of rows) {
    const label = groupRows?[row.group,row.variant.size].filter(Boolean).join(' · '):'';
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(row);
  }
  return <div data-mobile-stock-list className="space-y-5">
    {Array.from(groups, ([label, items]) => <section key={label} className="space-y-2">
      {label && <h2 className="px-1 text-xs font-bold uppercase tracking-wide text-primary">{label}</h2>}
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {items.map(({item,variant}) => <article data-stock-row key={item.id}>
          <button type="button" aria-label={ui('Item details for {0}', item.name)} aria-haspopup="dialog" aria-describedby={item.inventory_type !== 'service' ? 'stock-quantity-' + item.id : undefined}
            aria-expanded={expanded === item.id} onClick={event => onOpen(item, event.currentTarget)}
            className="flex min-h-[68px] w-full min-w-0 items-center gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
            <ProductThumb product={item} name={item.name} size={44}/>
            <span className="min-w-0 flex-1 break-words text-sm font-semibold leading-5">{inventoryDisplayName(item,{includeSize:false})}{showSizes&&!groupRows&&variant.size&&<span className="block text-xs font-normal text-muted-foreground">{variant.size}</span>}</span>
            {item.inventory_type !== 'service' && <span id={'stock-quantity-' + item.id} className="max-w-[42%] text-right">
              <strong className="block break-words text-base leading-5 tabular-nums text-primary"><OnHandAmount item={item} quantities={quantities} phone/></strong>
              <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">{ui('On hand')}</span>
            </span>}
            <ChevronRight size={14} className="shrink-0 text-muted-foreground" aria-hidden="true"/>
          </button>
        </article>)}
      </div>
    </section>)}
  </div>;
}
