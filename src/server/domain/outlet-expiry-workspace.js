import { businessDate } from '../../lib/business-date.js';
import { stockUnit } from '../../lib/item-units.js';
import { validPostingRuleAccount } from '../../lib/posting-rule-types.js';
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

async function recoveryAccountMappings(s, components) {
  const keys=['packaging_inventory','raw_material_inventory'];
  const [rules,treasury]=await Promise.all([readRecords(s.PostingRule,{rule_key:{$in:keys},is_active:{$ne:false}}),readRecords(s.TreasuryAccount)]);
  const accountIds=[...new Set([...rules.map(r=>r.account_id),...components.map(p=>p.inventory_account_id)].filter(Boolean))], accounts=new Map();
  for (let i=0;i<accountIds.length;i+=100) for(const a of await readRecords(s.Account,{id:{$in:accountIds.slice(i,i+100)}})) accounts.set(a.id,a);
  const cash=new Set(treasury.map(t=>t.gl_account_id));
  return components.map(p=>{
    const defaults=keys.filter(key=>key!=='packaging_inventory'||p.inventory_type==='packaging').map(key=>rules.filter(r=>r.rule_key===key)).find(rows=>rows.length);
    // An invalid explicit item account, or an ambiguous primary rule, must
    // not silently fall through to a different inventory account.
    const mapped=p.inventory_account_id || (defaults?.length===1 && defaults[0].account_id), account=accounts.get(mapped);
    const valid=validPostingRuleAccount(account,'packaging_inventory') && !cash.has(mapped) && !account.is_treasury && !account.is_control_account && account.account_number!=='1050';
    return {...p,inventory_account_id:valid?mapped:''};
  });
}

export async function loadOutletExpirySelection(s,pointKey,date) {
  const point=await outletExpiryPoint(s,pointKey);
  const [costs,warehouses]=await Promise.all([loadOutletExpiryBasis(s,point,date),destinations(s)]);
  const definitions=await items(s,costs.stock.products.map(p=>p.id));
  const raw=await items(s,definitions.flatMap(p=>(p.components||[]).map(c=>c.product_id)));
  const components=raw.length?await recoveryAccountMappings(s,raw):[];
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
