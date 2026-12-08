import {unitFactor} from '../../lib/item-units.js';
import {stockOnHandGroups} from '../../lib/stock-on-hand.js';

export const money=value=>Math.round(value*100)/100;
export const units=value=>Math.round(value*1000)/1000;
export const sum=(rows,key,round)=>round(rows.reduce((total,row)=>total+Number(row[key]),0));
const reconcile=()=>Error('Reconcile the recorded material consumption and its source lots before changing this batch.');

function sourceBalance(layer,product,balances){
  const matches=balances.filter(b=>b.product_id===product.id&&b.warehouse_id===layer.warehouse_id&&
    String(b.lot_number||'')===String(layer.lot_number||'')&&String(b.expiry_date||'')===String(layer.expiry_date||'')&&
    String(b.inventory_recovery_id||'')===String(layer.inventory_recovery_id||'')&&(!layer.balance_id||b.id===layer.balance_id));
  if(matches.length!==1)throw reconcile();
  const b=matches[0];
  if(b.quantity==null||b.total_value==null||!Number.isFinite(Number(b.quantity))||!Number.isFinite(Number(b.total_value))||
    b.quantity<0||b.total_value<0||!Number(b.quantity)&&Number(b.total_value))throw reconcile();
  return b;
}

// Restore the original lots and their carrying values when consumption decreases.
// For increases, use available original stock first, then eligible lots by expiry.
function changeLayers(source,required,product,balances,available,assetAccount,defaultAsset){
  const layers=source.map(layer=>({...layer}));
  let remaining=units(required-sum(layers,'quantity',units));
  const changes=[];
  if(remaining>0){
    const used=new Set(layers.map(layer=>sourceBalance(layer,product,balances).id));
    const additional=balances.filter(b=>b.product_id===product.id&&!used.has(b.id)&&available.get(b.id)>0)
      .sort((a,b)=>String(a.expiry_date||'9999').localeCompare(String(b.expiry_date||'9999'))||a.id.localeCompare(b.id));
    for(const b of additional)layers.push({balance_id:b.id,warehouse_id:b.warehouse_id,lot_number:b.lot_number||'',expiry_date:b.expiry_date||'',
      inventory_account_id:b.inventory_recovery_account_id,inventory_recovery_id:b.inventory_recovery_id||'',quantity:0,total_value:0});
  }
  for(const layer of (remaining<0?[...layers].reverse():layers)){
    if(!remaining)break;
    const balance=sourceBalance(layer,product,balances);
    const increasing=remaining>0;
    const q=increasing?Math.min(remaining,available.get(balance.id)||0):Math.min(-remaining,Number(layer.quantity));
    if(!q)continue;
    const account=assetAccount(layer.inventory_account_id||balance.inventory_recovery_account_id||defaultAsset(product));
    const qtyBefore=Number(increasing?balance.quantity:layer.quantity),valueBefore=Number(increasing?balance.total_value:layer.total_value);
    const amount=q===qtyBefore?valueBefore:money(valueBefore*q/qtyBefore);
    const quantity=increasing?q:-q,cost=increasing?amount:-amount;
    balance.quantity=units(Number(balance.quantity)-quantity);
    balance.total_value=money(Number(balance.total_value)-cost);
    if(balance.quantity>0)balance.unit_cost=balance.total_value/balance.quantity;
    layer.quantity=units(Number(layer.quantity)+quantity);layer.total_value=money(Number(layer.total_value)+cost);
    layer.balance_id=balance.id;layer.inventory_account_id=account.id;
    if(increasing)available.set(balance.id,units((available.get(balance.id)||0)-q));
    changes.push({balance,quantity,cost,accountId:account.id});
    remaining=units(remaining-quantity);
  }
  if(remaining)throw Error('There is insufficient eligible stock to correct '+product.name+'.');
  return {layers:layers.filter(l=>l.quantity>0),changes};
}

export function planMaterialCorrections({outputs,materials,actual,balances,products,warehouses,assetAccount,defaultAsset,originalIssues,originalAssetCredits,options}){
  const byProduct=new Map();
  for(const row of materials){
    const group=byProduct.get(row.material_id)||[];group.push(row);byProduct.set(row.material_id,group);
  }
  for(const id of actual.keys())if(!byProduct.has(id))byProduct.set(id,[]);
  const available=new Map(stockOnHandGroups([...products.values()],balances,warehouses).flatMap(group=>group.rows.map(row=>[row.id,row.available])));
  const materialChanges=[],updates=[];
  for(const [id,records] of byProduct){
    const product=products.get(id),first=records[0]||{unit:options.get(id).unit,assembly_build_consumption_method:'actual',assembly_build_source_lots:[]},source=first.assembly_build_source_lots;
    if(!product||!Array.isArray(source)||source.some(l=>!Number.isFinite(Number(l.quantity))||!Number.isFinite(Number(l.total_value))||l.quantity<0||l.total_value<0)||
      sum(source,'quantity',units)!==sum(records,'consumed_quantity',units)||sum(source,'total_value',money)!==sum(records,'total_cost',money))throw reconcile();
    const isActual=first.assembly_build_consumption_method==='actual';
    const allocations=outputs.map(output=>{
      const record=records.find(row=>row.production_order_id===output.order.id);
      const template=output.order.assembly_build_template_components||output.order.assembly_build_components||[];
      const unit=first.unit;
      const component=template.find(c=>c.product_id===id);
      const perUnit=component?Number(component.quantity)*unitFactor(component.unit,unit):Number(record?.standard_quantity||0)/Number(output.order.actual_output);
      const standard=perUnit*output.quantity;
      if(!Number.isFinite(standard)||standard<0)throw reconcile();
      return {output,record,standard,quantity:isActual?0:Math.ceil((standard-1e-9)*1000)/1000};
    });
    if(isActual){
      const total=actual.get(id)||0,weights=allocations.reduce((n,r)=>n+r.standard,0);
      if(!weights&&total)throw reconcile();
      let accumulated=0,previous=0;
      for(const entry of allocations){
        accumulated+=entry.standard;
        const position=total?units(total*accumulated/weights):0;entry.quantity=units(position-previous);previous=position;
      }
    }
    const required=sum(allocations,'quantity',units);
    const legacySource=source.map(l=>{
      if(l.inventory_account_id)return l;
      const matches=originalIssues.filter(m=>m.product_id===id&&m.source_warehouse_id===l.warehouse_id&&(m.lot_number||'')===(l.lot_number||''));
      const ids=new Set(matches.map(m=>m.inventory_account_id).filter(Boolean));
      if(!ids.size&&originalAssetCredits.size===1)ids.add([...originalAssetCredits][0]);
      if(ids.size!==1)throw reconcile();
      return {...l,inventory_account_id:[...ids][0]};
    });
    const {layers,changes}=changeLayers(legacySource,required,product,balances,available,assetAccount,defaultAsset);
    materialChanges.push(...changes);
    const totalCost=sum(layers,'total_value',money);
    let consumed=0,previousCost=0;
    for(const {output,record,standard,quantity} of allocations){
      if(!quantity&&!record)continue;
      consumed=units(consumed+quantity);
      const target=required?money(totalCost*consumed/required):0,cost=money(target-previousCost);previousCost=target;
      const material={production_order_id:output.order.id,material_id:id,material_name:first.material_name||product.name,unit:first.unit,
        standard_quantity:isActual?standard:quantity,consumed_quantity:quantity,issued_quantity:quantity,total_cost:cost,unit_cost:quantity?cost/quantity:0,
        assembly_build_id:output.order.assembly_build_id,assembly_build_consumption_method:first.assembly_build_consumption_method,
        assembly_build_source_lots:layers,assembly_build_shared_sources:outputs.length>1};
      updates.push({id:record?.id,material});
      if(quantity)output.materials.push(material);
    }
  }
  return {materialChanges,updates};
}
