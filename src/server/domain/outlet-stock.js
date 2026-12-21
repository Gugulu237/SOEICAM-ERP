import { createHash } from 'node:crypto';
import { readRecords } from './commercial-workspace.js';

const round = value => Math.round(value * 1000) / 1000;
const finished = product => ['assembly', 'finished_product'].includes(product.inventory_type);
const pick = (row, keys) => Object.fromEntries(keys.map(key => [key, row[key]]));
const productFields = ['id', 'name', 'inventory_type', 'unit_of_measure', 'storage_unit', 'size', 'flavor', 'image_url', 'is_active'];
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);
const observedTypes = ['daily_sales', 'delivery_shelf_check', 'retail_sale'];
const latestFirst = (a, b) => b.visit_date.localeCompare(a.visit_date) || Number(b.report_sequence||0)-Number(a.report_sequence||0) || (b.recorded_at || '').localeCompare(a.recorded_at || '') || (b.id || '').localeCompare(a.id || '');

// A positive shelf variance can be displayed for review, but does not prove
// new stock or an additional COGS debit. Carry the lowest verified count
// forward with later supplies, returns and reported retail depletions. A
// daily closing report already includes retail updates submitted that day.
function expiryQuantityCeiling(observations,productId,supplied,displayed) {
  const rows=observations.flatMap(o=>{
    const line=o.lines?.find(l=>l.product_id===productId);
    return line?[{type:o.report_type,date:o.visit_date,line}]:[];
  });
  const days=new Map();
  for(const row of rows) {
    if(!days.has(row.date)) days.set(row.date,[]);
    days.get(row.date).push(row);
  }
  let cap=Math.min(supplied,displayed), laterDays=0;
  for(const dayRows of days.values()) { // newest day and observation first
    let laterRetail=0,dailyDepletion=0;
    for(const {type,line} of dayRows) {
      const counted=Math.min(Number(line.quantity),Number(line.expected_closing??line.quantity));
      cap=Math.min(cap,counted+supplied-Number(line.cumulative_supplied)-laterDays-laterRetail);
      if(type==='retail_sale') laterRetail+=Number(line.sold_quantity||0);
      if(type==='daily_sales') dailyDepletion=Math.max(dailyDepletion,Number(line.sold_quantity||0)+Number(line.damaged_quantity||0));
    }
    // Only the day's separately timestamped retail sales have known intra-day
    // ordering. A daily total may describe sales already absent from a count.
    laterDays+=Math.max(laterRetail,dailyDepletion);
  }
  return round(Math.max(0,Math.min(cap,supplied-laterDays)));
}
async function byIds(entity, key, ids) {
  const unique = [...new Set(ids)].filter(Boolean), rows = [];
  for (let i = 0; i < unique.length; i += 100) rows.push(...await readRecords(entity, { [key]: { $in: unique.slice(i, i + 100) } }));
  return rows;
}

// Only actual supplied quantities establish outlet stock. Batch numbers come
// from the delivery's lot issues, never the current warehouse balance or an
// ordered quantity. Unknown historical batches stay explicitly unknown.
export function outletStockSnapshot(location, date, { orders = [], orderLines = [], fieldSales = [], fieldLines = [], movements = [], products = [], reports = [], expiredReturns = [] }, {expiryHistory = false, deliveriesOnly = false, excludeDailyId, reportPrices = false} = {}) {
  const atOutlet = row => (row.customer_id === location.customer_id && (row.location_id === location.id || location.customer_reporting_point && !row.location_id)) || Boolean(location.customer_reporting_point && location.reporting_parent_id && row.customer_id === location.reporting_parent_id && row.location_id === location.customer_id);
  const deliveredOrders = orders.filter(row => atOutlet(row) && ['delivered', 'partially_delivered', 'invoiced'].includes(row.status));
  const postedSales = fieldSales.filter(row => atOutlet(row) && row.status === 'approved_posted' && row.transaction_date <= date);
  const events = [], groups = new Map(), supported = new Map(products.filter(finished).map(product => [product.id, product]));
  const physicalReturns = [];
  const add = (id, quantity, day, unit, source) => {
    const product = supported.get(id), value = Number(quantity), dayOnly = day?.slice(0, 10);
    if (!product || !Number.isFinite(value) || !value || !dayOnly || dayOnly > date) return false;
    const stockUnit = product.unit_of_measure || product.storage_unit;
    if (unit && stockUnit && unit.trim().toLowerCase() !== stockUnit.trim().toLowerCase()) return false;
    events.push({ id, quantity: value, day: dayOnly });
    if (expiryHistory && source && value < 0) physicalReturns.push({product_id:id, quantity:-value, date:dayOnly, ...source});
    return true;
  };
  const delivery = (type, document, row, quantity, day, reference) => {
    if (!add(row.product_id, quantity, day, row.unit) || !(Number(quantity) > 0)) return;
    const dayOnly = day.slice(0, 10), key = `${type}:${document.id}:${dayOnly}`, product = supported.get(row.product_id);
    if (!groups.has(key)) groups.set(key, { document_type: type, document_id: document.id, document_number: reference || document.id,
      date: dayOnly, recorded_at: row.created_date || document.posted_at || document.updated_date || '', replacement: type === 'SpoilageRecord', lines: [] });
    const group = groups.get(key), lot = row.lot_number || '', expiry = row.expiry_date || '';
    const existing = group.lines.find(line => line.product_id === product.id && line.lot_number === lot && line.expiry_date === expiry);
    if (existing) existing.quantity = round(existing.quantity + Number(quantity));
    else group.lines.push({ product_id: product.id, product_name: product.name, image_url: product.image_url || '',
      unit: product.unit_of_measure || product.storage_unit || 'units', quantity: round(Number(quantity)), lot_number: lot, expiry_date: expiry });
  };
  const issue = (row, document, type, movementType) => row.document_id === document.id && (!row.document_type || row.document_type === type)
    && row.status === 'approved' && row.movement_type === movementType && !row.destination_warehouse_id;
  for (const order of deliveredOrders) {
    const actual = movements.filter(row => issue(row, order, 'SalesOrder', 'customer_delivery'));
    const movedProducts = new Set(actual.map(row => row.product_id));
    actual.forEach(row => delivery('SalesOrder', order, row, row.quantity, row.movement_date, order.order_number));
    orderLines.filter(row => row.order_id === order.id && !movedProducts.has(row.product_id)).forEach(row => {
      if (Number(row.delivered_quantity) > 0) delivery('SalesOrder', order, row, row.delivered_quantity, order.delivery_date || order.updated_date || order.order_date, order.order_number);
    });
  }
  for (const sale of postedSales) {
    const actual = movements.filter(row => issue(row, sale, 'FieldSale', 'field_delivery'));
    const movedProducts = new Set(actual.map(row => row.product_id));
    actual.forEach(row => delivery('FieldSale', sale, row, row.quantity, row.movement_date || sale.transaction_date, sale.sale_number));
    fieldLines.filter(row => row.field_sale_id === sale.id && !movedProducts.has(row.product_id)).forEach(row => delivery('FieldSale', sale, row, row.quantity, sale.transaction_date, sale.sale_number));
  }
  const pointKey = location.customer_reporting_point ? 'customer:' + location.customer_id : 'location:' + location.id;
  for (const record of expiredReturns.filter(atOutlet)) {
    const laterDelivery = record.record_type === 'outlet_replacement_delivery';
    if (laterDelivery) {
      if (record.status !== 'replaced' || record.sale_reversal || record.point_key !== pointKey) continue;
    } else if (record.record_type === 'field_expired_return') {
      movements.filter(row => row.document_type === 'SpoilageRecord' && row.document_id === record.id && row.product_id === record.product_id && row.status === 'approved' && row.movement_type === 'customer_return' && row.destination_warehouse_id === record.collection_warehouse_id)
        .forEach(row => add(row.product_id, -Math.abs(Number(row.quantity)), row.movement_date, undefined,
          {lot_number:record.returned_lot_number || '', reference:row.id}));
    } else continue;
    const replacementProductId = record.exchange_packaging_replacement_product_id || record.product_id;
    movements.filter(row => issue(row, record, 'SpoilageRecord', 'promotional_issue') && row.product_id === replacementProductId && row.source_warehouse_id === record.replacement_warehouse_id &&
      (!laterDelivery || (row.document_type === 'SpoilageRecord' && row.movement_date === record.replacement_date)))
      .forEach(row => delivery('SpoilageRecord', record, row, row.quantity, row.movement_date, record.record_number));
  }
  // An accountant can collect expired goods already sold to this point. The
  // signed receipt removes them from the outlet, without issuing finished
  // goods from a warehouse again. Its packaging movements concern other SKUs.
  for (const row of expiredReturns) {
    if (row.record_type === 'outlet_expiry_receipt' && row.status === 'written_off' && row.outlet_expiry_receipt_id &&
        row.point_key === pointKey && atOutlet(row) && Number(row.quantity) > 0) {
      add(row.product_id, -Number(row.quantity), row.reported_date);
    }
  }
  const documents = [...deliveredOrders.map(row => ({ ...row, type: 'SalesOrder' })), ...postedSales.map(row => ({ ...row, type: 'FieldSale' }))];
  movements.filter(row => documents.some(document => document.id === row.document_id && (!row.document_type || row.document_type === document.type)) && row.status === 'approved' && ['customer_return', 'field_delivery_return'].includes(row.movement_type) && !row.source_warehouse_id)
    .forEach(row => add(row.product_id, -Math.abs(Number(row.quantity)), row.movement_date, undefined,
      {source_id:row.document_id, source_type:documents.find(d=>d.id===row.document_id)?.type, lot_number:row.lot_number || '', reference:row.id}));
  // Drafts are personal work. A pending correction retains its last submitted
  // physical count until the reporter supplies another complete closing count.
  const effective=reports.flatMap(row=>{
    if(row.report_type!=='daily_sales')return [row];
    if(excludeDailyId && row.id===excludeDailyId)return [];
    if(row.status==='draft' || row.status==='returned')return row.stock_observation?[{...row,...row.stock_observation}]:[];
    return [row];
  });
  const observations = effective.filter(row => row.location_id === location.id && observedTypes.includes(row.report_type) && row.visit_date <= date).sort(latestFirst);
  const daily = observations.filter(row => row.report_type === 'daily_sales');
  const deliveries = [...groups.values()].map(group => {
    group.lines.sort((a, b) => [a.product_id, a.lot_number, a.expiry_date].join(':').localeCompare([b.product_id, b.lot_number, b.expiry_date].join(':')));
    const key = fingerprint([group.document_type, group.document_id, group.date, group.lines.map(line => [line.product_id, line.quantity, line.lot_number, line.expiry_date])]);
    const checked = observations.find(row => row.report_type === 'delivery_shelf_check' && row.delivery_key === key);
    return { ...group, key, shelf_check_id: checked?.id || '', shelf_checked_at: checked?.recorded_at || '', shelf_checked_by: checked?.employee_name || '' };
  }).sort((a, b) => b.date.localeCompare(a.date) || b.recorded_at.localeCompare(a.recorded_at) || a.key.localeCompare(b.key));
  if (deliveriesOnly) return { deliveries };
  const ids = [...new Set(events.filter(row => row.quantity > 0).map(row => row.id))];
  return { report_sequence: observations.reduce((max,row)=>Math.max(max,Number(row.report_sequence)||0),0), daily_report_submitted: daily.some(row => row.visit_date === date), deliveries,
    ...(expiryHistory ? {physical_returns:physicalReturns, observations:observations.map(r=>({date:r.visit_date, product_ids:(r.lines || []).map(l=>l.product_id)}))} : {}),
    snapshot_key: fingerprint([events, observations.map(row => [row.id, row.recorded_at, row.lines])]), products: ids.map(id => {
      const product = supported.get(id), relevant = events.filter(row => row.id === id), supplied = round(relevant.reduce((n, row) => n + row.quantity, 0));
      const previous = observations.find(row => row.visit_date < date && row.lines?.some(line => line.product_id === id));
      // Retail updates record movements, not physical counts. Reapply their
      // quantities to the latest physical anchor if an earlier close changes.
      const readings=observations.map(row=>({row,line:row.lines?.find(line=>line.product_id===id)})).filter(r=>r.line);
      const latest=readings[0]?.row;
      const countedReading=readings.find(({row})=>row.report_type!=='retail_sale');
      const counted=countedReading?.row,countedLine=countedReading?.line;
      function remaining(rows,carry){
        let sold=0;
        for(const {row,line} of rows){
          if(row.report_type==='retail_sale'){sold+=Number(line.sold_quantity||0);continue;}
          const count=carry?Math.min(Number(line.quantity),Number(line.expected_closing??line.quantity)):Number(line.quantity);
          return round(count+supplied-Number(line.cumulative_supplied)-sold);
        }
        return round(supplied-sold);
      }
      const opening=remaining(readings.filter(({row})=>row.visit_date<date),true);
      if (!Number.isFinite(opening) || opening < 0) throw new Error('Outlet stock history needs management review before a new daily report can be submitted.');
      const displayed=remaining(readings,false);
      const latestDaily = daily.find(row => row.lines?.some(line => line.product_id === id))?.lines.find(line => line.product_id === id);
      return { ...pick(product, productFields), ...(reportPrices&&{erp_price:Number(product.selling_price)>0?Number(product.selling_price):null}), cumulative_supplied: supplied, supplied_quantity: round(relevant.filter(row => row.quantity > 0).reduce((n, row) => n + row.quantity, 0)),
        ...(expiryHistory ? {expiry_quantity_ceiling:expiryQuantityCeiling(observations,id,supplied,displayed)} : {}),
        today_sold_quantity: round(daily.find(row => row.visit_date === date)?.lines?.find(line => line.product_id === id)?.sold_quantity ?? observations.filter(row => row.report_type === 'retail_sale' && row.visit_date === date).reduce((sum,row) => sum + Number(row.lines?.find(line => line.product_id === id)?.sold_quantity || 0),0)), last_report_type: latest?.report_type || '',
        opening_quantity: opening, display_quantity: Math.max(0, displayed), last_count_quantity: countedLine?.quantity ?? null, last_count_at: counted?.recorded_at || counted?.visit_date || null,
        stock_report_date: latest?.visit_date || null, last_report_date: previous?.visit_date || null, retail_price: latestDaily?.observed_price ?? null };
    }).sort((a, b) => a.name.localeCompare(b.name)) };
}

export async function loadOutletStock(svc, location, date, options) {
  if(location.customer_reporting_point){const customer=await svc.entities.Customer.get(location.customer_id);location={...location,reporting_parent_id:customer?.parent_id||''};}
  const scope=location.customer_reporting_point?{$or:[{customer_id:location.customer_id,$or:[{location_id:location.id},{location_id:''},{location_id:null},{location_id:{$exists:false}}]},...(location.reporting_parent_id?[{customer_id:location.reporting_parent_id,location_id:location.customer_id}]:[])]}:{location_id:location.id,customer_id:location.customer_id};
  const [orders, fieldSales, reports, expiredReturns] = await Promise.all([
    readRecords(svc.entities.SalesOrder, { ...scope, status: { $in: ['delivered', 'partially_delivered', 'invoiced'] } }),
    readRecords(svc.entities.FieldSale, { ...scope, status: 'approved_posted', transaction_date: { $lte: date } }),
    readRecords(svc.entities.OutletVisit, { location_id: location.id, report_type: { $in: observedTypes }, visit_date: { $lte: date } }),
    readRecords(svc.entities.SpoilageRecord, { record_type: { $in: ['field_expired_return', 'outlet_expiry_receipt', 'outlet_replacement_delivery'] }, ...scope, reported_date: { $lte: date } }),
  ]);
  const [orderLines, fieldLines, movements] = await Promise.all([
    byIds(svc.entities.SalesOrderLine, 'order_id', orders.map(row => row.id)),
    byIds(svc.entities.FieldSaleLine, 'field_sale_id', fieldSales.map(row => row.id)),
    byIds(svc.entities.StockMovement, 'document_id', [...orders, ...fieldSales, ...expiredReturns.filter(row => row.record_type !== 'outlet_expiry_receipt')].map(row => row.id)),
  ]);
  const products = await byIds(svc.entities.Product, 'id', [...orderLines, ...fieldLines, ...movements].map(row => row.product_id));
  return outletStockSnapshot(location, date, { orders, orderLines, fieldSales, fieldLines, movements, products, reports, expiredReturns }, options);
}
