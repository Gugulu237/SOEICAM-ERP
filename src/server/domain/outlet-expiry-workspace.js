import { businessDate } from '../../lib/business-date.js';
import { stockUnit } from '../../lib/item-units.js';
import { outletPackagingComponents } from '../../lib/outlet-expiry-packaging.js';
import { requireAccountantStock } from './accountant-stock-access.js';
import { journalDate } from './journal-validation.js';
import { readRecords } from './commercial-workspace.js';
import { outletExpiryPoint, outletExpiryPoints } from './outlet-expiry-points.js';
import { loadOutletExpiryBasis } from './outlet-expiry-costs.js';

export { outletExpiryPoint };
async function items(s, ids) {
  const unique=[...new Set(ids.filter(Boolean))], rows=[];
  for(let i=0;i<unique.length;i+=100) rows.push(...await readRecords(s.Product,{id:{$in:unique.slice(i,i+100)}}));
  return rows;
}
async function destinations(s) {
  const candidates=await readRecords(s.Warehouse,{warehouse_type:{$in:['packaging','raw_material']},is_active:{$ne:false}});
  const factory=candidates.filter(w=>!w.vehicle_id&&!w.custodian_employee_id&&!w.field_return_bin), packaging=factory.filter(w=>w.warehouse_type==='packaging');
  const locations=(packaging.length?packaging:factory).map(w=>({id:w.id,name:w.name})).sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  return {locations,default_warehouse_id:locations.length===1?locations[0].id:''};
}

export async function loadOutletExpirySelection(s,pointKey,date) {
  const point=await outletExpiryPoint(s,pointKey);
  const [costs,warehouses]=await Promise.all([loadOutletExpiryBasis(s,point,date),destinations(s)]);
  const definitions=await items(s,costs.stock.products.map(p=>p.id));
  const components=await items(s,definitions.flatMap(p=>(p.components||[]).map(c=>c.product_id)));
  const deliveryReferences=new Map(costs.stock.deliveries.map(d=>[d.document_type+':'+d.document_id,d.document_number]));
  const products=definitions.flatMap(p=>{
    const basis=costs.basis.get(p.id);
    if(!basis || basis.shelf_quantity<=0) return [];
    let packaging=[],packagingIssue='';
    try { packaging=outletPackagingComponents(p,components); }
    catch(error) { packagingIssue=error.message; }
    const source=basis.review_delivery;
    const costReview=source && {reference:deliveryReferences.get(source.source_type+':'+source.source_id) || source.source_id,
      date:source.date,journal_id:source.journal_id};
    return [{id:p.id,name:p.name,unit:stockUnit(p),sku:p.sku,image_url:p.image_url,
      product_family:p.product_family,category:p.category,inventory_type:p.inventory_type,size:p.size,flavor:p.flavor,
      available_quantity:basis.available_quantity,
      shelf_quantity:basis.shelf_quantity,cost_issue:basis.cost_issue,...(costReview && {cost_review:costReview}),packagingIssue,packaging}];
  }).sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  return {point,products,...warehouses,costs};
}

export async function outletExpiryWorkspace(client,user,body={}) {
  await requireAccountantStock(client,user);
  const s=client.asServiceRole.entities,today=businessDate(),date=body.date?journalDate(body.date):today;
  if(date>today) throw Error('The collection date cannot be in the future.');
  const needDirectory = !body.pointKey || body.pointDetailsOnly !== true;
  const [points,selection]=await Promise.all([needDirectory ? outletExpiryPoints(s) : null,body.pointKey?loadOutletExpirySelection(s,body.pointKey,date):null]);
  const {locations,default_warehouse_id}=selection || await destinations(s);
  // The public selector needs only counts and mappings. Do not serialize GL
  // data, historic costs, unrelated customer data or internal proof objects.
  const products=(selection?.products || []).map(({packaging,...p})=>({...p,packaging:packaging.map(
    ({product_id,product_name,unit,per_unit,can_recover})=>({product_id,product_name,unit,per_unit,can_recover}))}));
  return {date,...(needDirectory ? {points} : {}),products,locations,default_warehouse_id};
}
