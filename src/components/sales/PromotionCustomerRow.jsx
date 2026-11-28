import React, {useId} from 'react';
import {ChevronDown, Gift, MapPin, PackageOpen, RotateCcw, Store} from 'lucide-react';
import {formatAccountingXAF, formatQuantity} from '@/lib/formatters';
import {Link} from '@/lib/router';

export const historyTypes = {
  return: ['Expired returns', 'Retours périmés'],
  degustation: ['Dégustations', 'Dégustations'],
  exchange: ['Exchanges', 'Échanges'],
};
const icons = {return: PackageOpen, degustation: Gift, exchange: RotateCcw};
const colors = {
  return: 'bg-amber-50 text-amber-800',
  degustation: 'bg-teal-50 text-teal-800',
  exchange: 'bg-blue-50 text-blue-800',
};

export function historyAmount(metric, costs, t) {
  if (costs) return metric.value == null ? t('Value unavailable', 'Valeur indisponible') : formatAccountingXAF(metric.value);
  return metric.quantity == null ? t('Quantity unavailable', 'Quantité indisponible') : formatQuantity(metric.quantity) + ' ' + t('units', 'unités');
}

export function customerLabel(group, t) {
  return group.customer_name || (group.key === 'unassigned'
    ? t('No specific customer', 'Sans client identifié')
    : t('Customer', 'Client') + ' ' + group.customer_id);
}

function RecordDetails({row, costs, customerName, formatDay, t}) {
  const Icon = icons[row.kind];
  const delivery = row.source === 'replacement_delivery';
  // A branch can be its own customer record or a location attached to a customer.
  const branch = row.location_name || (row.customer_name !== customerName ? row.customer_name : '');
  return <article className="rounded-xl border bg-white p-3 text-sm sm:p-4">
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <span className={'inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-semibold ' + colors[row.kind]}>
          <Icon size={14} aria-hidden="true"/>{delivery ? t('Replacement delivery','Livraison de remplacement') : t(...historyTypes[row.kind])}
        </span>
        <p className="mt-2 break-words font-semibold"><time dateTime={row.date}>{formatDay(row.date)}</time>{row.reference && <span className="ml-2 font-normal text-muted-foreground">{row.reference}</span>}</p>
      </div>
      {costs && <span className="text-right font-semibold tabular-nums">{historyAmount(row, true, t)}</span>}
    </div>
    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {branch && <span className="inline-flex items-center gap-1"><MapPin size={13} aria-hidden="true"/>{branch}</span>}
      {row.employee_attribution_missing ? <span>{t('Employee not recorded', 'Employé non renseigné')}</span> : row.employee_name && <span>{row.employee_name}</span>}
      {row.recorded_by_employee_name && row.recorded_by_employee_id !== row.employee_id && <span>{t('Recorded by', 'Enregistré par')} {row.recorded_by_employee_name}</span>}
    </div>
    {(row.lines?.length > 0) && <ul className="mt-3 divide-y border-t">
      {row.lines.map((line, index) => <li key={(line.product_id || 'line') + '-' + index} className="py-2 last:pb-0">
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 break-words">{line.product_name || line.product_id || t('Product', 'Produit')}</span>
          <span className="shrink-0 font-medium tabular-nums">{formatQuantity(line.quantity)} {line.unit}</span>
        </div>
        {line.replacement_product_name && (line.replacement_product_id !== line.product_id || line.replacement_quantity !== line.quantity) &&
          <p className="mt-1 text-xs text-muted-foreground">{t('Replacement', 'Remplacement')} · {line.replacement_product_name} × {formatQuantity(line.replacement_quantity)}</p>}
        {delivery && line.return_reference && <p className="mt-1 text-xs text-muted-foreground">{t('Collection receipt','Bon de collecte')} · {line.return_reference}</p>}
        {delivery && costs && line.journal_id && <Link className="mt-1 inline-block text-xs font-semibold text-primary underline" to={'/accounting/journals/' + encodeURIComponent(line.journal_id)}>
          {t('View journal', "Voir l’écriture")} {line.journal_number}
        </Link>}
        {costs && row.kind === 'return' && row.lines.length > 1 && line.value != null &&
          <p className="mt-1 text-xs text-muted-foreground">{t('Expired loss', 'Perte sur périmés')} · {formatAccountingXAF(line.value)}</p>}
        {(line.recovered || []).map((pack, i) => <div key={(pack.product_id || 'pack') + '-' + i} className="mt-1 flex justify-between gap-3 pl-3 text-xs text-muted-foreground">
          <span>{t('Recovered', 'Récupéré')} · {pack.product_name || pack.product_id}</span><span className="shrink-0 tabular-nums">{formatQuantity(pack.quantity)} {pack.unit}</span>
        </div>)}
      </li>)}
    </ul>}
    {costs && row.kind === 'return' && (row.original_cost != null || row.recovered_value != null) &&
      <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t pt-2 text-xs text-muted-foreground">
        {row.original_cost != null && <div><dt className="inline">{t('Original cost', 'Coût d’origine')}</dt>{' '}<dd className="inline font-semibold">{formatAccountingXAF(row.original_cost)}</dd></div>}
        {row.recovered_value != null && <div><dt className="inline">{t('Recovered packaging', 'Emballages récupérés')}</dt>{' '}<dd className="inline font-semibold">{formatAccountingXAF(row.recovered_value)}</dd></div>}
      </dl>}
    {row.notes && <p className="mt-2 whitespace-pre-line break-words text-xs text-muted-foreground">{row.notes}</p>}
    {costs && row.journal_id && <Link className="mt-2 inline-block text-xs font-semibold text-primary underline" to={'/accounting/journals/' + encodeURIComponent(row.journal_id)}>
      {t('View journal', 'Voir l’écriture')} {row.journal_number}
    </Link>}
  </article>;
}

export default function PromotionCustomerRow({group, costs, open, onToggle, formatDay, t}) {
  const panelId = useId();
  const name = customerLabel(group, t);
  return <li>
    <button type="button" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={onToggle}
      className="flex w-full items-center gap-3 px-3 py-4 text-left outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary sm:px-5">
      <span className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-slate-50 text-slate-500 sm:flex"><Store size={17} aria-hidden="true"/></span>
      <span className="min-w-0 flex-1 break-words text-sm font-semibold">{name}</span>
      <span className="max-w-[48%] text-right text-sm font-bold tabular-nums">{historyAmount(group, costs, t)}</span>
      <ChevronDown aria-hidden="true" size={16} className={'shrink-0 text-muted-foreground transition-transform ' + (open ? 'rotate-180' : '')}/>
    </button>
    {open && <div id={panelId} className="space-y-3 border-t bg-slate-50 px-3 py-4 sm:px-5">
      <dl className="flex flex-wrap gap-2">{Object.entries(historyTypes).filter(([key]) => group.totals[key].count > 0).map(([key, label]) =>
        <div key={key} className="rounded-md border bg-white px-2.5 py-1.5 text-xs"><dt className="text-muted-foreground">
          {key === 'return' && costs ? t('Expired loss', 'Perte sur périmés') : t(...label)}</dt><dd className="mt-0.5 font-semibold tabular-nums">{historyAmount(group.totals[key], costs, t)}</dd></div>)}</dl>
      {group.records.map(row => <RecordDetails key={row.kind + '-' + row.id} row={row} costs={costs} customerName={name} formatDay={formatDay} t={t}/>)}
    </div>}
  </li>;
}
