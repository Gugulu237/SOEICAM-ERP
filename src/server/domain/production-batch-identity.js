import { readRecords } from './commercial-workspace.js';

export function printedBatchNumber(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || value.length > 80 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value))
    throw Error('Enter a single-line printed batch number of up to 80 characters.');
  return value.trim();
}

export function requiredPrintedBatchNumber(value) {
  const number = printedBatchNumber(value);
  if (!number) throw Error('Enter the batch number printed on the products.');
  return number;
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
  await assertAvailablePrintedNumber(stores, batch);
  return batch;
}

// Keep every previously printed number reserved so old product labels still trace to the same build.
export async function assertAvailablePrintedNumber(stores, batch, buildId) {
  const match = exactLabel(batch);
  const [orders, previous] = await Promise.all([
    readRecords(stores.ProductionOrder, {batch_number:match}),
    readRecords(stores.AuditLog, {action:'correct_assembly_build', assembly_build_previous_batch_number:match}),
  ]);
  const owns = id => buildId != null && id === buildId;
  if (orders.some(o => sameLabel(o.batch_number,batch) && !owns(o.assembly_build_id || o.id)) ||
      previous.some(a => sameLabel(a.assembly_build_previous_batch_number,batch) && !owns(a.entity_id)))
    throw Error('This production batch number is already in use');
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
