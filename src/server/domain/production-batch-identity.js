import { readRecords } from './commercial-workspace.js';

export function printedBatchNumber(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || value.length > 80 || !/^[\p{L}\p{N}][\p{L}\p{N} ._/#°()-]*$/u.test(value.trim()))
    throw Error('Enter a printed batch number of up to 80 letters, numbers or label separators.');
  return value.trim();
}

const exactLabel = label => ({$regex:'^' + label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&') + '$',$options:'i'});
const sameLabel = (left,right) => typeof left==='string' && left.trim().toLowerCase()===right.toLowerCase();

export async function resolveProductionBatchNumber(stores,{printed,existing,fallback}) {
  const requested = printedBatchNumber(printed);
  if (existing?.batch_number) {
    if (requested && requested !== existing.batch_number) throw Error('A production batch number cannot be changed after it is assigned');
    return existing.batch_number;
  }
  const batch = requested || fallback();
  const orders = await readRecords(stores.ProductionOrder,{batch_number:exactLabel(batch)});
  if (orders.some(row=>row.id!==existing?.id && sameLabel(row.batch_number,batch))) throw Error('This production batch number is already in use');
  return batch;
}

// Old opening stock or externally received stock may have a printed lot even
// without a production order. Combining them would make recalls ambiguous.
export async function assertUnusedProductionLots(stores,batch,productIds) {
  const match=exactLabel(batch);
  const query={product_id:{$in:productIds},$or:[{lot_number:match},{batch_number:match}]};
  const [balances,movements]=await Promise.all([readRecords(stores.StockBalance,query),readRecords(stores.StockMovement,query)]);
  if ([...balances,...movements].some(row=>productIds.includes(row.product_id) && (sameLabel(row.lot_number,batch)||sameLabel(row.batch_number,batch))))
    throw Error('This batch already has stock or stock history for a selected product. Verify the printed batch number.');
}
