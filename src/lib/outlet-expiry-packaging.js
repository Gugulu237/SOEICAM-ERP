import { exchangePackagingEnabled } from './exchange-packaging.js';
import { itemUnitCost, stockUnit, unitFactor } from './item-units.js';

// A SKU must be a recoverable container in THIS product's bill of materials.
// Neither the product's price nor the cost of the whole finished good is a
// packaging valuation. Keep missing costs explicit so they cannot be posted.
export function outletPackagingComponents(finishedGood, products) {
  const byId = new Map(products.map(p => [p.id, p])), totals = new Map();
  for (const component of finishedGood.components || []) {
    const pack = byId.get(component.product_id);
    if (!pack || !exchangePackagingEnabled(component, pack)) {
      if (component.recover_on_exchange === true) throw Error('Review the missing or invalid reusable packaging item in the assembly.');
      continue;
    }
    if (pack.is_active === false || pack.item_removed_at || pack.configuration_status === 'draft') throw Error('Review the inactive packaging item in the assembly.');
    const unit = stockUnit(pack), factor = unitFactor(component.unit || unit, unit);
    const quantity = Number(component.quantity) * factor;
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1e9) throw Error('Review the packaging quantity in the assembly.');
    let price = null;
    if (component.cost_source === 'manual') {
      if (component.unit_cost != null && component.unit_cost !== '') price = Number(component.unit_cost) / factor;
    } else if ([pack.purchase_price, pack.current_cost, pack.standard_cost].some(v => v != null && v !== '')) {
      price = itemUnitCost(pack);
    }
    const previous = totals.get(pack.id);
    totals.set(pack.id, {
      product_id: pack.id, product_name: pack.name, unit, per_unit: quantity + (previous?.per_unit || 0),
      inventory_account_id: pack.inventory_account_id || '', can_recover: (previous?.can_recover ?? true) && Number.isFinite(price) && price > 0 && !!pack.inventory_account_id,
      value: (previous?.value || 0) + quantity * (Number.isFinite(price) ? price : 0),
    });
  }
  return [...totals.values()].map(({value, ...row}) => ({...row, unit_cost: row.can_recover ? value / row.per_unit : null}));
}
