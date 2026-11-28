'use client';

import React, {useMemo, useState} from 'react';
import {PackageSearch, Search, SlidersHorizontal} from 'lucide-react';
import {Input} from '@/components/ui/input';
import {Button} from '@/components/ui/button';
import {ProductPhoto} from '@/components/shared/ProductThumb';
import ProductSortSelect from '@/components/shared/ProductSortSelect';
import {catalogueProduct, catalogueSections, CATALOGUE_FAMILIES} from '@/lib/product-catalogue';
import {normalizeProductText} from '@/lib/product-images';
import {compareProductSizes} from '@/lib/product-sorting';
import {validProductQuantity} from '@/lib/product-quantity';
import {useLocaleRender} from '@/lib/localization';
import {ui, uiMessage} from '@/lib/i18n';

function CostReview({product, id, french}) {
  const review = product.cost_review;
  const title = review
    ? (french ? 'Coût de livraison à vérifier' : 'Delivery cost to review')
    : (french ? 'Vérifier la limite de retour' : 'Review return limit');
  return <details id={id} className="mx-2 mb-2 rounded-md bg-amber-50 px-2 text-xs text-amber-950 sm:mx-3">
    <summary className="cursor-pointer py-2 font-medium">{title}</summary>
    <div className="space-y-1.5 pb-2">
      {review && <p className="break-words font-semibold">
        {french ? 'Livraison' : 'Delivery'} {review.reference} · <time dateTime={review.date}>{review.date}</time>
      </p>}
      <p>{review
        ? (french ? 'Rapprochez la sortie de stock de cette livraison avec le coût comptabilisé dans le grand livre.' : 'Match this delivery’s stock issue to its posted cost in the general ledger.')
        : uiMessage(product.cost_issue)}</p>
      {review?.journal_id && <a href={'/accounting/journals/'+encodeURIComponent(review.journal_id)} target="_blank" rel="noopener noreferrer"
        className="inline-block py-1 font-semibold underline" aria-label={french ? 'Ouvrir l’écriture dans un nouvel onglet' : 'Open journal in a new tab'}>
        {french ? 'Ouvrir l’écriture' : 'Open journal'}
      </a>}
    </div>
  </details>;
}

export default function OutletExpiryProductGrid({products, rows, onQuantityChange, disabled = false}) {
  const french = useLocaleRender() === 'fr';
  const [search, setSearch] = useState('');
  const [family, setFamily] = useState('');
  const [size, setSize] = useState('');
  const [sort, setSort] = useState('size');
  const [showFilters, setShowFilters] = useState(false);
  const catalog = useMemo(() => products.map(catalogueProduct), [products]);
  const families = CATALOGUE_FAMILIES.filter(([key]) => catalog.some(item => item.family === key));
  const familyItems = useMemo(() => family ? catalog.filter(item => item.family === family) : catalog, [catalog, family]);
  const sizes = useMemo(() => [...new Set(familyItems.map(item => item.size).filter(Boolean))].sort(compareProductSizes), [familyItems]);
  const sections = useMemo(() => {
    const terms = normalizeProductText(search).trim().split(/\s+/).filter(Boolean);
    const matches = familyItems.filter(item => (!size || size === item.size) && terms.every(term => item.search.includes(term)));
    return catalogueSections(matches, sort);
  }, [familyItems, search, size, sort]);
  const quantities = new Map(rows.map(row => [row.id, row.qty]));
  const atLimit = rows.length >= 50;

  if (!products.length) return <p className="rounded-lg bg-slate-50 p-4 text-sm text-muted-foreground">
    {french ? 'Aucune unité des livraisons enregistrées à ce point ne reste disponible pour un retour.' : 'No units from recorded deliveries remain available to return at this point.'}
  </p>;

  return <div className="min-w-0 space-y-3">
    <div className="flex gap-2">
      <div className="relative min-w-0 flex-1">
        <Search aria-hidden size={16} className="pointer-events-none absolute left-3 top-3.5 text-muted-foreground"/>
        <Input type="search" aria-label={ui('Search products')} placeholder={ui('Search by name, flavour or code')}
          value={search} disabled={disabled} onChange={event => setSearch(event.target.value)} className="pl-9"/>
      </div>
      <Button type="button" variant="outline" size="icon" aria-label={ui('Product filters')} aria-expanded={showFilters}
        disabled={disabled} onClick={() => setShowFilters(value => !value)} className="h-11 w-11 shrink-0"><SlidersHorizontal aria-hidden size={17}/></Button>
    </div>
    {families.length > 1 && <div role="group" aria-label={ui('Product type')} className="flex flex-wrap gap-1">
      {[[ '', 'All' ], ...families].map(([key, label]) => <button key={key} type="button" aria-pressed={family === key} disabled={disabled}
        onClick={() => {setFamily(key); setSize('');}}
        className={'min-h-10 rounded-lg px-3 text-sm font-medium ' + (family === key ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
        {ui(label)}
      </button>)}
    </div>}
    {showFilters && <div className="grid grid-cols-2 items-end gap-2">
      <label className="min-w-0 text-xs text-muted-foreground">{ui('Size')}
        <select aria-label={ui('Product size')} value={size} disabled={disabled} onChange={event => setSize(event.target.value)}
          className="mt-1 h-11 w-full min-w-0 rounded-lg border bg-white px-2 text-sm text-foreground">
          <option value="">{ui('All sizes')}</option>{sizes.map(value => <option key={value}>{value}</option>)}
        </select>
      </label>
      <ProductSortSelect value={sort} onChange={setSort} disabled={disabled} className="flex-col !items-stretch !gap-1"/>
    </div>}
    {atLimit && <p role="status" className="text-sm text-amber-800">
      {french ? 'Vous avez sélectionné 50 produits. Effacez une quantité pour ajouter un autre produit.' : 'You selected 50 products. Clear a quantity to add a different product.'}
    </p>}
    {sections.map(section => <section key={section.key} aria-label={[ui(section.label), section.size].filter(Boolean).join(' · ')}>
      <h4 className="mb-2 flex items-baseline gap-2 text-sm font-semibold">{ui(section.label)}
        {section.size && <span className="font-normal text-muted-foreground">{section.size}</span>}
      </h4>
      <div className="grid grid-cols-2 gap-2 min-[480px]:grid-cols-3 lg:grid-cols-4">
        {section.rows.map(({product}) => {
          const selected = quantities.has(product.id);
          const value = quantities.get(product.id) ?? '';
          const available = Math.max(0, Math.floor(Number(product.available_quantity) || 0));
          const maximum = Math.min(available, 100000000);
          const invalid = selected && !validProductQuantity(value, maximum, true);
          const blocked = disabled || (!selected && (maximum === 0 || atLimit));
          const name = (french ? 'Unités périmées : ' : 'Expired units: ') + product.name;
          const hint = 'returnable-' + product.id;
          return <article key={product.id} className={'flex min-w-0 flex-col overflow-hidden rounded-xl border bg-white ' +
            (selected ? 'border-primary ring-1 ring-primary' : 'border-slate-200')}>
            <label className="flex flex-1 cursor-text flex-col">
              <ProductPhoto product={product} className="h-20 w-full bg-slate-50 sm:h-24" imageClassName="p-1.5"
                sizes="(max-width: 479px) 45vw, (max-width: 639px) 30vw, 170px"/>
              <span className="flex flex-1 flex-col gap-1 p-2 sm:p-3">
                <span className="break-words text-sm font-semibold leading-tight">{product.name}</span>
                <span id={hint} className="mb-1 text-xs text-muted-foreground">{ui('{0} available', available)}</span>
                <span className="mt-auto text-xs font-medium">{french ? 'Unités retournées' : 'Units returned'}</span>
                <Input type="number" inputMode="numeric" min={0} max={maximum} step={1} placeholder="0" value={value}
                  disabled={blocked} aria-label={name} aria-invalid={invalid || undefined}
                  aria-describedby={[hint, invalid && hint + '-error', product.cost_issue && hint + '-cost'].filter(Boolean).join(' ')}
                  onChange={event => onQuantityChange(product.id, event.target.value)} className="bg-white tabular-nums"/>
              </span>
            </label>
            {invalid && <p id={hint + '-error'} className="px-2 pb-2 text-xs text-red-700 sm:px-3">
              {french ? `Saisissez un nombre entier de 0 à ${maximum}.` : `Enter a whole number from 0 to ${maximum}.`}
            </p>}
            {product.cost_issue && <CostReview product={product} id={hint+'-cost'} french={french}/>}
          </article>;
        })}
      </div>
    </section>)}
    {!sections.length && <div className="rounded-xl border border-dashed px-3 py-6 text-center">
      <PackageSearch aria-hidden size={24} className="mx-auto mb-2 text-muted-foreground"/>
      <p className="text-sm">{ui('No products match your search.')}</p>
      <Button type="button" variant="link" disabled={disabled} onClick={() => {setSearch(''); setFamily(''); setSize('');}}>{ui('Clear filters')}</Button>
    </div>}
  </div>;
}
