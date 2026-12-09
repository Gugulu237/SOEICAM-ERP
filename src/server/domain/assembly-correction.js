import {assertAvailablePrintedNumber,assertUnusedProductionLots,requiredPrintedBatchNumber} from './production-batch-identity.js';
import {createHash} from 'node:crypto';
import {readRecords} from './commercial-workspace.js';
import {principalRole} from './roles.js';
import {isActiveAccountant} from '../../lib/accountant-stock-access.js';
import {postJournal} from './field-ops.js';
import {batchExpiryDate} from '../../lib/production-batch.js';
import {businessDate} from '../../lib/business-date.js';
import {isActualAssemblyMaterial} from '../../lib/assembly-materials.js';
import {stockUnit} from '../../lib/item-units.js';
import {productComponentType} from '../../lib/assembly-components.js';
import {planMaterialCorrections,money,sum,units} from './assembly-correction-materials.js';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Stock movements, sales and returns keep their originally posted lot reference.
const stockNumber = order => order.assembly_build_stock_batch_number || order.batch_number;
const byOrder=(a,b)=>String(a.order_number||a.id).localeCompare(String(b.order_number||b.id),undefined,{numeric:true})||a.id.localeCompare(b.id);
const index=rows=>new Map(rows.map(r=>[r.id,r]));
const sortLines=rows=>[...rows].sort((a,b)=>a.product_id.localeCompare(b.product_id));
const conflict=message=>Object.assign(Error(message),{status:409});
const evidence=()=>Error('This assembly has incomplete posting evidence. Its notes can still be corrected.');
const validNumber=(n,round)=>n!=null&&Number.isFinite(Number(n))&&Number(n)>=0&&round(Number(n))===Number(n);

function quantities(input,options,label){
  if(!Array.isArray(input)||input.length>options.size)throw Error('Review the '+label+' lines.');
  const entries=new Map();
  for(const line of input){
    const option=options.get(line?.product_id),q=Number(line?.quantity);
    if(!option||entries.has(line.product_id)||!['string','number'].includes(typeof line.quantity)||!Number.isFinite(q)||q<=0||q>1e9||q!==units(q)||
      (line.unit!=null&&line.unit!==option.unit)||(['ea','each','unit','units','cup'].includes(String(option.unit).toLowerCase())&&!Number.isInteger(q)))throw Error('Review the '+label+' quantities and units.');
    entries.set(line.product_id,q);
  }
  return entries;
}

async function loadBatch(stores,orderId){
  if(typeof orderId!=='string'||!orderId)throw Error('Choose a posted assembly.');
  const selected=await stores.ProductionOrder.get(orderId);
  if(!selected||selected.production_method!=='assembly_build'||selected.status!=='released')throw Error('Choose a posted assembly.');
  const buildId=selected.assembly_build_id||selected.id;
  const orders=selected.assembly_build_id?(await readRecords(stores.ProductionOrder,{assembly_build_id:buildId})).sort(byOrder):[selected];
  if(!orders.length||orders.some(o=>o.production_method!=='assembly_build'||o.status!=='released'||o.batch_number!==selected.batch_number||stockNumber(o)!==stockNumber(selected)||o.production_date!==selected.production_date))throw evidence();
  const materials=await readRecords(stores.ProductionMaterial,{production_order_id:{$in:orders.map(o=>o.id)}});
  const ids=[...new Set([...orders.map(o=>o.product_id),...materials.map(m=>m.material_id),...orders.flatMap(o=>(o.assembly_build_template_components||o.assembly_build_components||[]).map(c=>c.product_id).filter(Boolean))])];
  const products=index(await readRecords(stores.Product,{id:{$in:ids}}));
  const rows=orders.map(o=>({product_id:o.product_id,product_name:o.product_name,quantity:Number(o.actual_output),unit:stockUnit(products.get(o.product_id)||{})}));
  const options=new Map(),totals=new Map();
  const actualMode=orders.some(o=>o.assembly_build_consumption_mode==='actual_materials')||materials.some(m=>m.assembly_build_consumption_method==='actual');
  if(actualMode)for(const o of orders)for(const c of o.assembly_build_template_components||[]){
    const p=products.get(c.product_id);
    if(isActualAssemblyMaterial(p)&&p.is_active!==false&&!p.item_removed_at)options.set(p.id,{product_id:p.id,product_name:p.name,unit:stockUnit(p)});
  }
  for(const m of materials.filter(m=>m.assembly_build_consumption_method==='actual')){
    options.set(m.material_id,{product_id:m.material_id,product_name:m.material_name,unit:m.unit});
    totals.set(m.material_id,units((totals.get(m.material_id)||0)+Number(m.consumed_quantity)));
  }
  const actualMaterials=[...totals].filter(([,quantity])=>quantity>0).map(([id,quantity])=>({...options.get(id),quantity}));
  const revision=Number(selected.assembly_build_correction_revision||0);
  if(orders.some(o=>Number(o.assembly_build_correction_revision||0)!==revision))throw evidence();
  return {orders,materials,products,options,actualMode,workspace:{buildId,batch_number:selected.batch_number,production_date:selected.production_date,revision,
    rows,actualMaterials:sortLines(actualMaterials),materialOptions:sortLines([...options.values()]),actual_material_mode:actualMode,notes:selected.notes||'',can_correct:true}};
}

function correctOutput(output,balance,outputHistory){
  const o=output.order,oldQty=Number(o.actual_output),oldCost=Number(o.total_material_cost);
  if(!balance||!validNumber(balance.quantity,units)||!validNumber(balance.total_value,money)||balance.warehouse_id!==(o.output_warehouse_id||o.warehouse_id)||
    (balance.lot_number||balance.batch_number)!==stockNumber(o)||balance.quantity>oldQty||money(balance.total_value-oldCost)>0)throw evidence();
  const quantityDelta=units(output.quantity-oldQty),costDelta=money(output.cost-oldCost);
  const remaining=units(Number(balance.quantity)+quantityDelta),value=money(Number(balance.total_value)+costDelta);
  const downstream=Number(balance.quantity)!==oldQty||Number(balance.total_value)!==oldCost||outputHistory;
  if(remaining<0||value<0||remaining===0&&value!==0)throw Error('The correction exceeds the finished stock still available from this batch.');
  if(downstream&&Math.abs(output.cost*oldQty-oldCost*output.quantity)>0.000001)throw Error('Part of this batch has already moved. A quantity correction must preserve its posted unit cost.');
  return {quantityDelta,costDelta,remaining,value};
}

async function postChanges(stores,user,state,desired,actual,eventId,reason){
  const {orders,materials,products,workspace,options}=state,ids=[...products.keys()];
  const date=businessDate(),buildId=workspace.buildId,outputJournalId=orders[0].output_journal_id;
  if(!outputJournalId||!materials.length||orders.some(o=>o.output_journal_id!==outputJournalId||!validNumber(o.actual_output,units)||Number(o.actual_output)<=0||!validNumber(o.total_material_cost,money)))throw evidence();
  const [journal,journalLines,balances,warehouses,periods,accounts,rules,treasury,movements]=await Promise.all([
    stores.JournalEntry.get(outputJournalId),readRecords(stores.JournalLine,{journal_id:outputJournalId}),readRecords(stores.StockBalance,{product_id:{$in:ids}}),
    readRecords(stores.Warehouse),readRecords(stores.AccountingPeriod,{start_date:{$lte:date},end_date:{$gte:date}}),readRecords(stores.Account),
    readRecords(stores.PostingRule,{is_active:true}),readRecords(stores.TreasuryAccount),
    readRecords(stores.StockMovement,{$or:[{document_id:buildId},{production_order_id:{$in:orders.map(o=>o.id)}},{product_id:{$in:orders.map(o=>o.product_id)},lot_number:stockNumber(orders[0])},{product_id:{$in:orders.map(o=>o.product_id)},batch_number:stockNumber(orders[0])}]})
  ]);
  if(!journal||journal.status!=='posted'||journal.source_document_type!=='AssemblyBuild'||journal.source_document_id!==buildId||!journalLines.length)throw evidence();
  if(!periods.length||periods.some(p=>p.status!=='open'))throw Error('An open accounting period is required for the correction date.');
  const accountsById=index(accounts),cashIds=new Set(treasury.map(a=>a.gl_account_id));
  const assetAccount=id=>{
    const a=accountsById.get(id);
    if(!a||a.account_type!=='asset'||a.normal_balance!=='debit'||a.is_active===false||a.is_posting===false||a.is_treasury||a.account_number==='1050'||cashIds.has(id)||(a.currency&&a.currency!=='XAF'))throw evidence();
    return a;
  };
  const defaultAsset=product=>assetAccount(product.inventory_account_id||rules.find(r=>r.rule_key==='raw_material_inventory')?.account_id).id;
  const impacts=new Map(),add=(id,value)=>impacts.set(id,money((impacts.get(id)||0)+value));
  const overheadIds=[...new Set(journalLines.filter(l=>Number(l.credit)>0&&['cogs','expense','other_expense'].includes(accountsById.get(l.account_id)?.account_type)).map(l=>l.account_id))];
  const outputs=orders.map(order=>{
    const receipts=movements.filter(m=>m.document_id===buildId&&m.production_order_id===order.id&&m.movement_type==='production_output'&&m.journal_id===journal.id);
    if(receipts.length!==1||money(sum(materials.filter(m=>m.production_order_id===order.id),'total_cost',money)+Number(order.assembly_build_overhead||0))!==Number(order.total_material_cost))throw evidence();
    const debitIds=[...new Set(journalLines.filter(l=>Number(l.debit)>0).map(l=>l.account_id))];
    const configured=products.get(order.product_id)?.inventory_account_id;
    const accountId=order.assembly_build_inventory_account_id||(debitIds.length===1?debitIds[0]:configured);
    if(!debitIds.includes(accountId))throw evidence();
    assetAccount(accountId);
    const quantity=desired.get(order.product_id),oldOverhead=Number(order.assembly_build_overhead||0);
    const perUnit=order.assembly_build_overhead_per_unit??(oldOverhead/Number(order.actual_output));
    const overhead=money(perUnit*quantity),overheadDelta=money(overhead-oldOverhead);
    if(overheadDelta){
      const account=order.assembly_build_overhead_account_id||(overheadIds.length===1?overheadIds[0]:'');
      if(!overheadIds.includes(account))throw evidence();
      add(account,-overheadDelta);
    }
    return {order,accountId,quantity,overhead,perUnit,materials:[]};
  });
  const originalAssetCredits=new Set(journalLines.filter(l=>l.credit>0&&accountsById.get(l.account_id)?.account_type==='asset').map(l=>l.account_id));
  const {materialChanges,updates}=planMaterialCorrections({outputs,materials,actual,options,balances,products,warehouses,assetAccount,defaultAsset,originalAssetCredits,
    originalIssues:movements.filter(m=>m.document_id===buildId&&m.movement_type==='production_issue')});
  const changedBalances=new Map(),stockMovements=[],orderChanges=new Map();
  for(const {balance,quantity,cost,accountId} of materialChanges){
    changedBalances.set(balance.id,balance);add(accountId,-cost);
    stockMovements.push({product_id:balance.product_id,product_name:products.get(balance.product_id).name,quantity:Math.abs(quantity),total_value:Math.abs(cost),unit_cost:Math.abs(cost/quantity),
      movement_type:quantity>0?'production_issue':'production_return',[quantity>0?'source_warehouse_id':'destination_warehouse_id']:balance.warehouse_id,
      production_order_id:balance.production_order_id||'',lot_number:balance.lot_number||'',expiry_date:balance.expiry_date||undefined,inventory_account_id:accountId,
      assembly_build_source_balance_id:balance.id,...(balance.inventory_recovery_id?{inventory_recovery_id:balance.inventory_recovery_id}:{})});
  }
  for(const output of outputs){
    const o=output.order;
    output.cost=money(sum(output.materials,'total_cost',money)+output.overhead);
    if(output.cost<=0)throw Error('Each finished product must have a positive carrying value.');
    const received=balances.filter(b=>b.production_order_id===o.id&&b.product_id===o.product_id&&b.warehouse_id===(o.output_warehouse_id||o.warehouse_id));
    if(received.length!==1)throw evidence();
    const balance=received[0];
    const downstream=movements.some(m=>m.document_id!==buildId&&!(m.document_type==='AssemblyBuildCorrection'&&m.assembly_build_id===buildId)&&m.status!=='cancelled'&&m.product_id===o.product_id&&
      (m.production_order_id===o.id||m.lot_number===stockNumber(o)||m.batch_number===stockNumber(o)));
    const {quantityDelta,costDelta,remaining,value}=correctOutput(output,balance,downstream);
    if(quantityDelta||costDelta){
      balance.quantity=remaining;balance.total_value=value;balance.unit_cost=remaining?value/remaining:output.cost/output.quantity;
      changedBalances.set(balance.id,balance);add(output.accountId,costDelta);
      // Stock ledgers infer direction from the warehouse side. Opposing quantity
      // and value changes require separate legs, even on the same finished lot.
      const legs=quantityDelta*costDelta<0?[[quantityDelta,0],[0,costDelta]]:[[quantityDelta,costDelta]];
      for(const [q,v] of legs){
        const incoming=q>0||!q&&v>0;
        stockMovements.push({product_id:o.product_id,product_name:o.product_name,quantity:Math.abs(q),total_value:Math.abs(v),unit_cost:output.cost/output.quantity,
          movement_type:'stock_adjustment',[incoming?'destination_warehouse_id':'source_warehouse_id']:balance.warehouse_id,production_order_id:o.id,
          lot_number:stockNumber(o),batch_number:stockNumber(o),expiry_date:o.expiry_date,assembly_build_output_delta:q,assembly_build_output_value_delta:v});
      }
    }
    const components=o.assembly_build_components||[],stockIds=new Set(materials.filter(m=>m.production_order_id===o.id).map(m=>m.material_id));
    const corrected=[...components.filter(c=>!stockIds.has(c.product_id)),...output.materials.map(m=>{
      const original=components.find(c=>c.product_id===m.material_id)||o.assembly_build_template_components?.find(c=>c.product_id===m.material_id)||{};
      return {...original,component_type:productComponentType(products.get(m.material_id)),product_id:m.material_id,product_name:m.material_name,
        quantity:m.consumed_quantity/output.quantity,unit:m.unit,cost_source:'manual',unit_cost:m.unit_cost,line_cost:m.total_cost/output.quantity};
    })];
    orderChanges.set(o.id,{actual_output:output.quantity,planned_output:output.quantity,total_material_cost:output.cost,actual_cost_per_unit:output.cost/output.quantity,
      assembly_build_overhead:output.overhead,assembly_build_overhead_per_unit:output.perUnit,assembly_build_components:corrected});
  }
  const lines=[...impacts].filter(([,v])=>v!==0).map(([account_id,v])=>({account_id,debit:v>0?v:0,credit:v<0?-v:0}));
  let journalId='';
  if(lines.length){
    const posted=await postJournal({entities:stores},{entryDate:date,description:('Assembly correction '+workspace.batch_number+' — '+reason).slice(0,1000),sourceModule:'manufacturing',
      sourceDocumentType:'AssemblyBuildCorrection',sourceDocumentId:eventId,userId:user.id,lines});
    if(posted.reused)throw evidence();
    journalId=posted.journal.id;
  }
  for(const {id,material} of updates){
    if(id)await stores.ProductionMaterial.update(id,material);
    else await stores.ProductionMaterial.create(material);
  }
  for(const b of changedBalances.values())await stores.StockBalance.update(b.id,{quantity:b.quantity,total_value:b.total_value,unit_cost:b.unit_cost});
  for(const movement of stockMovements)await stores.StockMovement.create({...movement,assembly_build_id:buildId,document_type:'AssemblyBuildCorrection',
    document_id:eventId,journal_id:journalId,status:'approved',movement_date:date,created_by:user.id,reason});
  for(const id of new Set([...changedBalances.values()].map(b=>b.product_id))){
    const lots=balances.filter(b=>b.product_id===id),q=sum(lots,'quantity',units),v=sum(lots,'total_value',money);
    if(q>0&&Number.isFinite(v))await stores.Product.update(id,{current_cost:v/q});
  }
  return {orderChanges,journalId};
}

export function canCorrectPostedAssembly(user,employee){
  if(!user?.id)return false;
  if(String(user.role).toLowerCase()==='admin')return true;
  return employee?.user_id===user.id && isActiveAccountant(principalRole(user,employee),employee);
}

export async function assemblyCorrectionAction(stores,user,employee,body){
  if(!canCorrectPostedAssembly(user,employee))throw Object.assign(Error('Only the General Manager or Accountant can edit a posted assembly.'),{status:403});
  if(body.action==='assemblyCorrectionWorkspace')return (await loadBatch(stores,body.orderId)).workspace;
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.requestKey||''))throw Error('Use a valid correction reference.');
  const reason=typeof body.reason==='string'?body.reason.trim():'';
  if(!reason||reason.length>1000)throw Error('Enter a correction reason of up to 1000 characters.');
  if(typeof body.notes!=='string'||body.notes.length>2000)throw Error('Keep assembly notes within 2000 characters.');
  const eventId='AC-'+hash([user.id,body.requestKey]).slice(0,40);
  const printed=body.batchNumber===undefined?undefined:requiredPrintedBatchNumber(body.batchNumber);
  const productionDate=body.productionDate;
  if(productionDate!==undefined&&(!batchExpiryDate(productionDate)||productionDate>businessDate()))throw Error('Enter a valid production date through today.');
  const payload=hash([body.orderId,body.revision,reason,body.notes,body.rows,body.actualMaterials,...(printed===undefined?[]:[printed]),...(productionDate===undefined?[]:[{productionDate}])]);
  const prior=await stores.AuditLog.get(eventId);
  if(prior){
    if(prior.action!=='correct_assembly_build'||prior.assembly_build_correction_payload!==payload)throw conflict('This correction reference was already used for different details.');
    return {...prior.assembly_build_correction_result,reused:true};
  }
  const state=await loadBatch(stores,body.orderId),before=state.workspace;
  if(body.revision!==before.revision)throw conflict('This batch has changed. Reopen its current details before correcting it.');
  const desired=quantities(body.rows,new Map(before.rows.map(r=>[r.product_id,r])),'finished product');
  if(desired.size!==before.rows.length)throw Error('Include each finished product in the batch.');
  const actual=quantities(body.actualMaterials,state.options,'actual material');
  const numeric=before.rows.some(r=>desired.get(r.product_id)!==r.quantity)||actual.size!==before.actualMaterials.length||before.actualMaterials.some(r=>actual.get(r.product_id)!==r.quantity);
  if(numeric&&state.actualMode&&!actual.size)throw Error('Enter the actual raw materials used in this batch.');
  const dated=productionDate!==undefined&&productionDate!==before.production_date;
  const renamed=printed!==undefined && printed!==before.batch_number;
  if(renamed){
    await assertAvailablePrintedNumber(stores,printed,before.buildId);
    if(printed.toLowerCase()!==stockNumber(state.orders[0])?.toLowerCase())
      await assertUnusedProductionLots(stores,printed,state.orders.map(o=>o.product_id));
  }
  if(!dated&&!renamed&&!numeric&&state.orders.every(o=>(o.notes||'')===body.notes))throw Error('Change the batch date, number, quantities or notes before saving.');
  const {orderChanges,journalId}=numeric?await postChanges(stores,user,state,desired,actual,eventId,reason):{orderChanges:new Map(),journalId:''};
  const now=new Date().toISOString(),revision=before.revision+1,name=employee?.full_name||user.full_name||user.email||user.id;
  const dateChange=dated?{production_date:productionDate,expiry_date:batchExpiryDate(productionDate)}:{};
  if(dated){
    for(const order of state.orders){
      // Transferred lots can retain the product and label without a production-order link.
      const lot=stockNumber(order);
      const matches=await readRecords(stores.StockBalance,{product_id:order.product_id,$or:[{production_order_id:order.id},...(lot?[{lot_number:lot},{batch_number:lot}]:[])]});
      for(const balance of matches)await stores.StockBalance.update(balance.id,{expiry_date:dateChange.expiry_date});
    }
  }
  const orders=[];
  for(const o of state.orders){
    const labelChange=renamed ? {
      assembly_build_stock_batch_number:stockNumber(o),
      ...(o.assembly_build_batch_owner_id ? {assembly_build_batch_number:printed} : {batch_number:printed}),
    } : {};
    const saved=await stores.ProductionOrder.update(o.id,{...orderChanges.get(o.id),...labelChange,...dateChange,notes:body.notes,assembly_build_correction_revision:revision,
      assembly_build_corrected_at:now,assembly_build_corrected_by:user.id,assembly_build_corrected_by_name:name,assembly_build_correction_reason:reason,assembly_build_correction_journal_id:journalId});
    orders.push({id:o.id,order_number:o.order_number,product_id:o.product_id,product_name:o.product_name,quantity:saved.actual_output,total_cost:saved.total_material_cost});
  }
  const result={buildId:before.buildId,batch_number:printed??before.batch_number,revision,orders,journal_id:journalId};
  await stores.AuditLog.create({id:eventId,action:'correct_assembly_build',module:'manufacturing',entity_type:'AssemblyBuild',entity_id:before.buildId,user_id:user.id,user_name:name,
    description:'Corrected assembly '+before.batch_number+': '+reason,assembly_build_correction_payload:payload,assembly_build_correction_reason:reason,
    ...(renamed?{assembly_build_previous_batch_number:before.batch_number}:{}),
    assembly_build_correction_before:{production_date:before.production_date,batch_number:before.batch_number,notes:before.notes,rows:before.rows,actualMaterials:before.actualMaterials,orders:state.orders.map(o=>({id:o.id,notes:o.notes||'',quantity:o.actual_output,total_cost:o.total_material_cost}))},
    assembly_build_correction_after:{production_date:productionDate??before.production_date,batch_number:result.batch_number,notes:body.notes,rows:orders,actualMaterials:[...actual].map(([id,quantity])=>({...state.options.get(id),quantity}))},
    assembly_build_correction_result:result});
  return result;
}
