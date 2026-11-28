import { businessDate } from '../../lib/business-date.js';
import { journalCents } from './journal-validation.js';
import { readRecords } from './commercial-workspace.js';
import { loadOutletStock } from './outlet-stock.js';
import { outletExpiryStockLocation } from './outlet-expiry-points.js';
import { loadOutletExpiryCostLayers } from './outlet-expiry-cost-proof.js';

const historyIssue = 'Reconcile the original deliveries and earlier returns at this sales point.';
const missingCost = 'The next delivery has no verifiable posted cost of goods sold. Review its stock issue and original sale journal.';
const missingReplacement = 'Review the original exchange journal and the stock issued for this replacement.';
const backdated = 'A later shelf report or return exists for this product. Reconcile that activity before backdating a collection.';
const fail = message => { throw Error(message); };
function scaled(v) {
  const n=Number(v), value=Math.round(n*1000);
  if (v == null || !Number.isFinite(n) || n<0 || !Number.isSafeInteger(value) || Math.abs(value-n*1000)>1e-5) fail(historyIssue);
  return value;
}
// Round once in cents; the last portion receives exactly the remaining
// carrying value. BigInt avoids losing a cent for large quantities or values.
function portion(value, taken, quantity) {
  return Number((BigInt(value)*BigInt(taken)*2n + BigInt(quantity)) / (BigInt(quantity)*2n));
}
function consume(layer, quantity, explicitCents) {
  if (quantity<=0 || quantity>layer.remaining) fail(historyIssue);
  const cents=layer.cents==null ? null : (explicitCents ?? portion(layer.cents,quantity,layer.remaining));
  if (cents!=null) {
    if (cents>layer.cents || (quantity===layer.remaining && cents!==layer.cents)) fail(historyIssue);
    layer.cents-=cents;
  }
  layer.remaining-=quantity;
  return cents;
}
function remove(layers, qty, predicate=()=>true) {
  for (const layer of layers) {
    if (!qty) return;
    if (!layer.remaining || !predicate(layer.original)) continue;
    const take=Math.min(layer.remaining,qty);
    consume(layer,take);
    qty-=take;
  }
  if (qty) fail(historyIssue);
}
const orderLayers=(a,b) => (a.date||'').localeCompare(b.date||'') || (a.source_id||'').localeCompare(b.source_id||'')
  || (a.lot_number||'').localeCompare(b.lot_number||'') || (a.movement_id||'').localeCompare(b.movement_id||'');

function sourceAccount(layer) {
  if(layer.source_type==='SpoilageRecord')return layer.basis_kind==='replacement'?layer.basis_account_id:null;
  if(['SalesOrder','FieldSale'].includes(layer.source_type) && !layer.basis_kind)return layer.cogs_account_id;
  return null;
}

// Use FIFO by dispatch date, with stable source/lot/issue tie-breakers, when
// the accountant counts products without a batch number. Explicit earlier
// receipts and source-specific returns retain their own identities. Unknown
// delivery costs occupy their place in the queue; never skip them for a price.
export function outletExpiryProductBasis(product, evidence, receipts, physicalReturns, hasLaterActivity=false) {
  try {
    const shelf=Math.min(scaled(product.display_quantity),scaled(product.cumulative_supplied),scaled(product.expiry_quantity_ceiling??product.display_quantity));
    if (hasLaterActivity) return {shelf_quantity:shelf/1000,available_quantity:0,cost_issue:backdated,layers:[]};
    const layers=[...evidence].sort(orderLayers).map(original=>({
      original, remaining:scaled(original.quantity),
      cents:original.movement_id && original.journal_id && sourceAccount(original) && original.total_value!=null ? journalCents(original.total_value) : null,
    }));
    const known=new Map();
    for (const layer of layers) {
      if (!layer.remaining || (layer.original.movement_id && known.has(layer.original.movement_id))) fail(historyIssue);
      if (layer.original.movement_id) known.set(layer.original.movement_id,layer);
    }
    if (layers.reduce((s,l)=>s+l.remaining,0)!==scaled(product.supplied_quantity)) fail(historyIssue);
    // Reserve the exact source issue and value that earlier accountant receipts
    // already reclassified. Earlier retail sells are reflected in the shelf cap.
    for (const receipt of receipts) {
      if (!Array.isArray(receipt.cost_allocations) || !receipt.journal_id || !receipt.outlet_expiry_receipt_id) fail(historyIssue);
      let qty=0;
      for (const a of receipt.cost_allocations) {
        const l=known.get(a.movement_id), quantity=scaled(a.quantity);
        if (!l || l.cents==null || a.source_id!==l.original.source_id || a.source_type!==l.original.source_type ||
            a.journal_id!==l.original.journal_id || sourceAccount(a)!==sourceAccount(l.original) ||
            (a.basis_journal_id||'')!==(l.original.basis_journal_id||'') || a.value==null) fail(historyIssue);
        consume(l,quantity,journalCents(a.value)); qty+=quantity;
      }
      if (qty!==scaled(receipt.quantity)) fail(historyIssue);
    }
    for (const ret of [...physicalReturns].sort((a,b)=>a.date.localeCompare(b.date)||String(a.reference).localeCompare(String(b.reference)))) {
      remove(layers,scaled(ret.quantity),l=>l.date<=ret.date && (!ret.source_id||ret.source_id===l.source_id && ret.source_type===l.source_type) && (!ret.lot_number||ret.lot_number===l.lot_number));
    }
    const remaining=layers.reduce((s,l)=>s+l.remaining,0);
    if (shelf>remaining) fail(historyIssue);
    remove(layers,remaining-shelf);
    let available=0, reviewDelivery;
    for (const l of layers) {
      if (!l.remaining) continue;
      if (l.cents==null || l.cents<=0) {
        const source=l.original;
        reviewDelivery={source_type:source.source_type,source_id:source.source_id,date:source.date,
          journal_id:source.review_journal_id || source.journal_id || ''};
        break;
      }
      available+=l.remaining;
    }
    const costIssue=reviewDelivery?.source_type==='SpoilageRecord'?missingReplacement:missingCost;
    return {shelf_quantity:shelf/1000,available_quantity:available/1000,cost_issue:reviewDelivery?costIssue:'',review_delivery:reviewDelivery,layers};
  } catch (e) {
    if (e.message!==historyIssue && !e.message.startsWith('Journal amounts must') && !e.message.startsWith('Enter valid journal')) throw e;
    return {shelf_quantity:Number(product.display_quantity)||0,available_quantity:0,cost_issue:historyIssue,layers:[]};
  }
}

export async function loadOutletExpiryBasis(s,point,date) {
  const location=await outletExpiryStockLocation(s,point), today=businessDate(), options={expiryHistory:true};
  const [stock,receipts,latest]=await Promise.all([
    loadOutletStock({entities:s},location,date,options),
    readRecords(s.SpoilageRecord,{point_key:point.key,record_type:'outlet_expiry_receipt',status:'written_off'}),
    date<today?loadOutletStock({entities:s},location,today,options):null,
  ]);
  const evidence=await loadOutletExpiryCostLayers(s,stock.deliveries,date), basis=new Map();
  for (const p of stock.products) {
    const prior=receipts.filter(r=>r.customer_id===point.customer_id && (r.location_id||'')===(point.location_id||'') && r.product_id===p.id);
    const later=prior.some(r=>r.reported_date>date) || !!latest && (latest.physical_returns.some(r=>r.product_id===p.id && r.date>date)
      || latest.observations.some(o=>o.date>date && o.product_ids.includes(p.id)));
    basis.set(p.id,outletExpiryProductBasis(p,evidence.get(p.id)||[],prior,stock.physical_returns.filter(r=>r.product_id===p.id),later));
  }
  return {stock,basis};
}

export async function allocateOutletExpiryCosts(s,point,date,lines,preloaded) {
  const {basis}=preloaded || await loadOutletExpiryBasis(s,point,date), result=new Map();
  for (const line of lines) {
    const entry=basis.get(line.product_id), requested=scaled(line.quantity);
    if (!entry || !requested || requested>scaled(entry.available_quantity)) fail(entry?.cost_issue || 'This quantity exceeds the recorded stock at this point.');
    const allocations=[];let needed=requested;
    for (const saved of entry.layers) {
      if (!needed) break;
      if (!saved.remaining) continue;
      const layer={...saved}, take=Math.min(needed,layer.remaining), cents=consume(layer,take), source=layer.original;
      if (cents==null || !source.movement_id) fail(missingCost);
      const expense=source.basis_kind==='replacement'?{basis_kind:'replacement',basis_account_id:source.basis_account_id}:{cogs_account_id:source.cogs_account_id};
      allocations.push({source_type:source.source_type,source_id:source.source_id,journal_id:source.journal_id,basis_journal_id:source.basis_journal_id||'',
        movement_id:source.movement_id,...expense,lot_number:source.lot_number||'',expiry_date:source.expiry_date||'',
        delivery_date:source.date,quantity:take/1000,value:cents/100});
      needed-=take;
    }
    if (needed || result.has(line.product_id)) fail(historyIssue);
    result.set(line.product_id,allocations);
  }
  return result;
}
