import { accountingPeriodRange } from '../../lib/accounting-period.js';
import { readRecords } from './commercial-workspace.js';

const posted = {production_method:'assembly_build', status:'released'};
const buildKey = order => order.assembly_build_id || order.id;
const postedAt = order => order.completed_at || order.qc_released_at || order.created_date;
const newest = (a,b) => (Date.parse(b.posted_at) || 0) - (Date.parse(a.posted_at) || 0) || a.order_id.localeCompare(b.order_id);

function summarize(orders) {
  const groups = new Map();
  for (const order of orders) {
    const key = buildKey(order);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(order);
  }
  return [...groups.values()].map(group => {
    group.sort((a,b)=>String(a.order_number || a.id).localeCompare(String(b.order_number || b.id),undefined,{numeric:true}));
    const first=group[0];
    return {
      order_id:first.id, batch_number:first.batch_number || first.order_number,
      production_date:first.production_date, posted_at:postedAt(first),
      outputs:group.map(o=>({id:o.id,order_number:o.order_number,product_name:o.product_name,product_id:o.product_id,quantity:o.actual_output,unit:o.output_unit || '',expiry_date:o.expiry_date,total_cost:o.total_material_cost})),
    };
  }).sort(newest);
}

function siblings(stores, order) {
  return order.assembly_build_id ? readRecords(stores.ProductionOrder, {...posted,assembly_build_id:order.assembly_build_id}) : [order];
}

export async function assemblyBatchHistory(stores, body, canCorrect=false) {
  if (body.orderId) {
    const order=await stores.ProductionOrder.get(body.orderId);
    if (!order || order.production_method!==posted.production_method || order.status!==posted.status) throw Error('Posted assembly not found.');
    const rows=await siblings(stores,order);
    const [batch]=summarize(rows);
    const [materials,original]=await Promise.all([
      readRecords(stores.ProductionMaterial,{production_order_id:{$in:rows.map(o=>o.id)}}),
      order.assembly_build_id ? stores.AuditLog.get(order.assembly_build_id) : null,
    ]);
    const originalOutputs = original?.assembly_build_result?.orders || [];
    return {batch:{...batch,can_correct:canCorrect,outputs:batch.outputs.map(output=>({...output,unit:output.unit || originalOutputs.find(o=>o.id===output.id)?.unit || ''})),
      posted_by:original?.user_name || '', notes:order.notes || '', warehouse_name:order.output_warehouse_name || '',
      correction_revision:order.assembly_build_correction_revision || 0, corrected_at:order.assembly_build_corrected_at,
      corrected_by:order.assembly_build_corrected_by_name || '', correction_reason:order.assembly_build_correction_reason || '',
      materials:materials.map(m=>({id:m.id,order_id:m.production_order_id,material_name:m.material_name,quantity:m.consumed_quantity,unit:m.unit,cost:m.total_cost,method:m.assembly_build_consumption_method})),
    }};
  }
  if (body.latest) {
    const candidates=await Promise.all([
      stores.ProductionOrder.filter(posted,'-completed_at',1),
      stores.ProductionOrder.filter({...posted,completed_at:null},'-qc_released_at',1),
      stores.ProductionOrder.filter({...posted,completed_at:null,qc_released_at:null},'-created_date',1),
    ]);
    const first=candidates.flat().sort((a,b)=>newest({posted_at:postedAt(a),order_id:a.id},{posted_at:postedAt(b),order_id:b.id}))[0];
    return {batch:first?summarize(await siblings(stores,first))[0]:null};
  }
  const period=accountingPeriodRange({mode:'custom',from:body.from,to:body.to},{allowOpenEnded:true});
  if (!period) throw Error('Choose a valid date range.');
  const query={...posted};
  if(period.from || period.to) query.production_date={...(period.from&&{$gte:period.from}),...(period.to&&{$lte:period.to})};
  return {batches:summarize(await readRecords(stores.ProductionOrder,query))};
}
