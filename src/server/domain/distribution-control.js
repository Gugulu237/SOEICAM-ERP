import {degustationQuantity} from './degustation-stock.js';
import {stockStaff,eligibleStockRecipient} from './employee-custody.js';
import {requireStaff,round2,round3,today,audit,stockTransfer} from './field-ops.js';
import {customerAcquisitions,readRecords} from './commercial-workspace.js';
import {dispatchAction,dispatchReconciliationData,topUpDispatchStock} from './dispatch-operations.js';
import {finishedProduct,periodDates,validateCustodyLines} from './commercial-rules.js';
import {principalRole,normalizeRole} from './roles.js';
import {stockUnit} from '../../lib/item-units.js';
import {DISPATCH_MANAGER_ROLES,canIssueDeliveryStock} from '../../lib/operations-access.js';
import {centralInventoryMode} from './centralized-inventory-policy.js';

export const DISTRIBUTION_ACTIONS=['distributionControl','distributionIssueWorkspace','issueDistributionStock','closeDistributionRun','recoverLegacyCustody'];
const pick=(row,fields)=>Object.fromEntries(fields.split(' ').map(key=>[key,row?.[key]]));
const open=['loaded','in_transit'];
const storage=['finished_goods','cold_room','general'];
async function byIds(entity,field,ids,filters={}){const unique=[...new Set(ids)].filter(Boolean),result=[];for(let i=0;i<unique.length;i+=100)result.push(...await readRecords(entity,{...filters,[field]:{$in:unique.slice(i,i+100)}}));return result;}
const keyOf=(user,body)=>{if(!/^[a-f\d-]{36}$/i.test(body.requestKey || ''))throw Error('Reopen the stock form for a valid request reference');return user.id+':'+body.requestKey;};

// Reconciliation reuses the same checked engine as the run detail. This small
// read-only snapshot adapter avoids one set of database reads per agent/run.
function snapshotStores(tables){return {entities:Object.fromEntries(Object.entries(tables).map(([name,rows])=>[name,{filter:async(query={},_sort,limit=200,offset=0)=>rows.filter(row=>Object.entries(query).every(([key,value])=>value&&typeof value==='object'&&'$in' in value?value.$in.includes(row[key]):row[key]===value)).slice(offset,offset+limit)}]))};}

async function overview(svc,{from,to}){
  const dateFilter=from===to?from:{$gte:from,$lte:to};
  const inPeriod=date=>date && date>=from && date<=to;
  const s=svc.entities;
  const [rawStaff,vehicles,warehouses,products,allOpen,periodSales,acquisitions,periodOrders]=await Promise.all([
    readRecords(s.Employee),readRecords(s.Vehicle),readRecords(s.Warehouse),readRecords(s.Product,{inventory_type:{$in:['assembly','finished_product']}}),
    readRecords(s.Dispatch,{status:{$in:open}}),
    readRecords(s.FieldSale,{$or:[{transaction_date:dateFilter},{sale_reversal_date:dateFilter}],status:'approved_posted'}),
    customerAcquisitions(s.Customer,{from,to}),
    readRecords(s.SalesOrder,{$or:[{order_date:dateFilter},{sale_reversal_date:dateFilter}],status:'invoiced',sales_supply_recorded_at:{$exists:true},dispatch_id:{$ne:''}}),
  ]);
  const [staff,datedRuns,supplyRuns]=await Promise.all([
    stockStaff(s,rawStaff),
    readRecords(s.Dispatch,{$or:[{dispatch_date:dateFilter},...(inPeriod(today())?[{status:'returned'}]:[])]}),
    byIds(s.Dispatch,'id',[...periodSales,...periodOrders].map(record=>record.dispatch_id)),
  ]);
  // A performance period must never hide goods still held from an earlier issue.
  const runs=[...new Map([...datedRuns,...supplyRuns,...allOpen].map(run=>[run.id,run])).values()];
  const ids=runs.map(r=>r.id),legacyLocations=warehouses.filter(w=>w.warehouse_type==='commercial_custody'&&!w.employee_delivery_custody),fieldReturnLocations=warehouses.filter(w=>w.warehouse_type==='quarantine'&&(w.field_return_bin||w.customer_supply_return_bin));
  const [lines,fieldSales,orders,balances,runMovements,extraMovements,journals]=await Promise.all([
    byIds(s.DispatchLine,'dispatch_id',ids),byIds(s.FieldSale,'dispatch_id',ids),byIds(s.SalesOrder,'dispatch_id',ids),
    byIds(s.StockBalance,'warehouse_id',[...warehouses.filter(w=>storage.includes(w.warehouse_type)).map(w=>w.id),...runs.filter(r=>open.includes(r.status)).map(r=>r.vehicle_warehouse_id),...legacyLocations.map(w=>w.id),...fieldReturnLocations.map(w=>w.id)]),
    byIds(s.StockMovement,'document_id',ids),byIds(s.StockMovement,'dispatch_id',ids),byIds(s.JournalEntry,'id',[...periodSales.map(v=>v.journal_id),...periodOrders.map(v=>v.sales_supply_journal_id)]),
  ]);
  const [fieldLines,orderLines,supplyMovements,expiredReturns]=await Promise.all([byIds(s.FieldSaleLine,'field_sale_id',fieldSales.map(v=>v.id)),byIds(s.SalesOrderLine,'order_id',orders.map(v=>v.id)),byIds(s.StockMovement,'document_id',[...fieldSales,...orders].map(v=>v.id)),byIds(s.SpoilageRecord,'dispatch_id',ids)]);
  const movements=[...new Map([...runMovements,...extraMovements,...supplyMovements].map(m=>[m.id,m])).values()];
  // Use physical balances, including held/expired lots, rather than loaded totals,
  // expected quantities or reconciliation success. Pending returns still hold stock.
  const occupiedLocations=new Set(balances.filter(b=>Number.isFinite(Number(b.quantity))&&round3(b.quantity)>0).map(b=>b.warehouse_id));
  const holdsStock=run=>open.includes(run.status)&&(occupiedLocations.has(run.vehicle_warehouse_id)||fieldReturnLocations.some(w=>occupiedLocations.has(w.id)&&(run.vehicle_id?w.field_return_bin&&w.vehicle_id===run.vehicle_id:w.customer_supply_return_bin&&w.source_warehouse_id===run.vehicle_warehouse_id)));
  const currentHolders=new Set([
    ...allOpen.filter(holdsStock).map(run=>run.salesperson_id),
    ...legacyLocations.filter(w=>occupiedLocations.has(w.id)).map(w=>w.custodian_employee_id),
  ].filter(Boolean));
  const snapshot=snapshotStores({Dispatch:allOpen,DispatchLine:lines,SalesOrder:orders,FieldSale:fieldSales,StockBalance:balances,StockMovement:movements,SalesOrderLine:orderLines,FieldSaleLine:fieldLines});
  const views=await Promise.all(runs.map(async run=>{
    const view={...pick(run,'id dispatch_number dispatch_date status warehouse_id warehouse_name vehicle_id vehicle_name vehicle_warehouse_id driver_id driver_name salesperson_id salesperson_name route_name total_loaded_value total_returned_value return_date'),has_current_stock:holdsStock(run),customer_returns:expiredReturns.filter(r=>r.dispatch_id===run.id&&r.record_type==='field_expired_return').map(r=>pick(r,'id record_number customer_name product_id product_name quantity unit returned_lot_number returned_expiry_date status return_received_at'))};
    try{const recon=await dispatchReconciliationData(run.central_inventory_cutover_id?svc:snapshot,run);return {...view,reconciliation:{...recon,orders:recon.orders.map(o=>pick(o,'id order_number')),fieldSales:recon.fieldSales.map(v=>pick(v,'id sale_number'))},error:''};}catch(e){return {...view,error:e.message,reconciliation:null};}
  }));
  const proven=new Set(views.flatMap(v=>v.reconciliation?.fieldSales.map(s=>s.id) || [])),posted=new Set(journals.filter(j=>j.status==='posted').map(j=>j.id));
  const provenOrders=new Set(views.flatMap(v=>v.reconciliation?.orders.map(o=>o.id)||[]));
  const journalById=new Map(journals.map(j=>[j.id,j]));
  const suppliedOrders=periodOrders.filter(o=>{const j=journalById.get(o.sales_supply_journal_id);return provenOrders.has(o.id)&&j?.status==='posted'&&j.source_document_type==='Invoice'&&j.source_document_id===o.invoice_id;}).map(o=>({...o,commercial_id:o.salesperson_id}));
  const sales=[...periodSales.filter(v=>proven.has(v.id)&&posted.has(v.journal_id)),...suppliedOrders];
  const agents=staff.filter(e=>eligibleStockRecipient(e)||currentHolders.has(e.id)||runs.some(r=>r.salesperson_id===e.id)).map(agent=>{
    const matching=sales.filter(sale=>sale.commercial_id===agent.id),own=matching.filter(sale=>inPeriod(sale.transaction_date||sale.order_date)),reversed=matching.filter(sale=>inPeriod(sale.sale_reversal?.date)).reduce((sum,sale)=>sum+Number(sale.total||0),0),customers=acquisitions.filter(c=>c.acquired_by_id===agent.id);
    return {...pick(agent,'id full_name status'),has_current_stock:currentHolders.has(agent.id),sales:round2(own.reduce((sum,v)=>sum+Number(v.total || 0),0)-reversed),cash_collected:round2(own.reduce((sum,v)=>sum+Number(v.amount_collected || 0),0)),credit:round2(own.reduce((sum,v)=>sum+Number(v.amount_due ?? Math.max(0,Number(v.total || 0)-Number(v.amount_collected || 0))),0)),supplies:own.length,customers_supplied:new Set(own.map(v=>v.customer_id)).size,new_customers:customers.length,verified_customers:customers.filter(c=>c.acquisition_verified==='verified_unique').length,open_runs:views.filter(r=>r.salesperson_id===agent.id&&r.has_current_stock).length};
  });
  const productMap=new Map(products.map(p=>[p.id,p]));
  const legacy=legacyLocations.map(w=>({...pick(w,'id name custodian_employee_id'),lots:balances.filter(b=>b.warehouse_id===w.id&&Number(b.quantity)>0).map(b=>({...pick(b,'id product_id product_name quantity lot_number expiry_date qc_status'),unit:stockUnit(productMap.get(b.product_id) || {})}))})).filter(w=>w.lots.length);
  return {date:to,from,to,agents,runs:views,legacy,unverified_supplies:periodSales.length+periodOrders.length-sales.length,
    products:products.map(p=>({...pick(p,'id name image_url inventory_type is_active configuration_status'),unit:stockUnit(p)})),
    staff:staff.filter(eligibleStockRecipient).map(e=>({...pick(e,'id full_name status'),role:normalizeRole(e.access_template||e.role)})),
    vehicles:vehicles.map(v=>pick(v,'id name registration warehouse_id is_active')),
    warehouses:warehouses.filter(w=>storage.includes(w.warehouse_type)&&w.is_active!==false).map(w=>pick(w,'id name warehouse_type')),
    warehouse_stock:balances.filter(b=>warehouses.some(w=>w.id===b.warehouse_id&&storage.includes(w.warehouse_type))).map(b=>pick(b,'warehouse_id product_id quantity qc_status expiry_date'))};
}

export async function distributionControlAction(client,user,body){
  const {role,employee}=await requireStaff(client,user,DISPATCH_MANAGER_ROLES,'Distribution inventory control');
  if(role!=='admin'&&employee?.status!=='active')throw Error('An active Distribution management staff account is required');
  if(['distributionIssueWorkspace','issueDistributionStock'].includes(body.action)&&!canIssueDeliveryStock(role))throw Error('Only warehouse management or the General Manager can issue delivery goods');
  const svc=client.asServiceRole,s=svc.entities;
  const central=await centralInventoryMode(s);
  if(central&&['distributionIssueWorkspace','issueDistributionStock','recoverLegacyCustody'].includes(body.action))throw Error('Use centralized company stock; goods issues are no longer required.');
  if(body.action==='distributionIssueWorkspace') {
    client.auth.assertModule?.('distribution');
    const [rawStaff,vehicles,warehouses,products,runs]=await Promise.all([readRecords(s.Employee,{status:'active'}),readRecords(s.Vehicle,{is_active:true}),readRecords(s.Warehouse,{is_active:true}),readRecords(s.Product,{inventory_type:{$in:['assembly','finished_product']},is_active:true}),readRecords(s.Dispatch,{status:{$in:open}})]);
    const staff=await stockStaff(s,rawStaff);
    const locations=warehouses.filter(w=>storage.includes(w.warehouse_type));
    const [balances,activities]=await Promise.all([byIds(s.StockBalance,'warehouse_id',locations.map(w=>w.id)),byIds(s.DriverActivity,'dispatch_id',runs.map(run=>run.id),{type:'trip_returned'})]);
    const returned=new Set(activities.filter(row=>row.type==='trip_returned').map(row=>row.dispatch_id));
    // Only assignment/return state is needed to choose a new issue or top-up.
    // Do not load financial or performance reports for the issue form.
    const activeLoads=runs.map(run=>({...pick(run,'id dispatch_number salesperson_id driver_id vehicle_id warehouse_id vehicle_warehouse_id status'),return_pending:Boolean(run.unsold_return_request_id),returned_to_base:Boolean(run.return_date||returned.has(run.id))}));
    return {products:products.map(p=>({...pick(p,'id name image_url inventory_type is_active configuration_status'),unit:stockUnit(p)})),staff:staff.filter(eligibleStockRecipient).map(e=>({...pick(e,'id full_name status'),role:normalizeRole(e.access_template||e.role)})),vehicles:vehicles.map(v=>pick(v,'id name registration warehouse_id is_active')),warehouses:locations.map(w=>pick(w,'id name warehouse_type')),warehouse_stock:balances.map(b=>pick(b,'warehouse_id product_id quantity qc_status expiry_date')),active_loads:activeLoads};
  }
  if(body.action==='distributionControl'&&principalRole(user,employee)!=='admin')throw Error('Only top administrators can view reports across distribution teams.');
  if(body.action==='distributionControl'){
    const day=body.date || today();
    const period=body.from!==undefined || body.to!==undefined ? periodDates(body.from,body.to) : periodDates(day,day);
    if(!body.from && day>today())throw Error('Choose today or an earlier reporting date');
    return {...await overview(svc,period),centralized_inventory:central||{enabled:false}};
  }
  if(body.action==='issueDistributionStock'){
    if(body.existingDispatchId!==undefined||body.topUpPolicy!==undefined){
      if(typeof body.existingDispatchId!=='string'||!body.existingDispatchId||body.topUpPolicy!=='add-to-current-stock-v1')throw Error('Refresh the issue form to review the existing load before adding goods.');
      keyOf(user,body);
      const dispatch=await s.Dispatch.get(body.existingDispatchId);
      if(!dispatch)throw Error('Select the existing load before adding goods.');
      return topUpDispatchStock(svc,user,dispatch,body);
    }
    const key=keyOf(user,body),snapshot=JSON.stringify([body.commercialId,body.driverId,body.vehicleId,body.warehouseId,body.lines,String(body.notes || '').slice(0,2000)]);
    const previous=(await readRecords(s.DispatchRequest,{distribution_request_key:key}))[0];
    if(previous){if(previous.distribution_request_payload!==snapshot)throw Error('These goods were already issued. Open the recorded run before changing the load.');return dispatchAction(client,user,{action:'approveDispatchRequest',requestId:previous.id});}
    if(body.date && body.date!==today())throw Error('New stock loading is recorded on the current business date');
    const rows=body.lines;
    if(!Array.isArray(rows)||!rows.length||rows.length>100||new Set(rows.map(r=>r?.product_id)).size!==rows.length)throw Error('Choose 1 to 100 distinct finished products');
    const products=await byIds(s.Product,'id',rows.map(r=>r?.product_id));
    const items=rows.map(row=>{const p=products.find(p=>p.id===row?.product_id);if(!finishedProduct(p)||p.is_active===false||p.configuration_status==='draft'||typeof row.quantity==='boolean'||!Number.isFinite(Number(row.quantity))||round3(row.quantity)<=0)throw Error('Choose active finished products and positive loading quantities');return {product_id:p.id,product_name:p.name,unit:stockUnit(p),quantity:round3(row.quantity),degustation_quantity:degustationQuantity(row.degustation_quantity??0)};});
    if(items.some(item=>item.degustation_quantity>item.quantity))throw Error('Dégustation quantity cannot exceed the total issued quantity.');
    const request=await s.DispatchRequest.create({request_number:'DR-'+crypto.randomUUID().slice(0,12).toUpperCase(),request_date:today(),source_warehouse_id:body.warehouseId,vehicle_id:body.vehicleId,driver_id:body.driverId,commercial_id:body.commercialId,salesperson_id:body.commercialId,items,status:'pending_approval',notes:String(body.notes || '').slice(0,2000),distribution_request_key:key,distribution_request_payload:snapshot});
    return dispatchAction(client,user,{action:'approveDispatchRequest',requestId:request.id});
  }
  if(body.action==='closeDistributionRun'){
    const run=await s.Dispatch.get(body.dispatchId);if(!run)throw Error('Select a delivery run');if(run.status==='completed')return {reused:true};if(run.status!=='returned')throw Error('Receive the vehicle stock before closing this run');
    const recon=await dispatchReconciliationData(svc,run);
    if(!recon.rows.length&&Number(run.total_loaded_value)>0)throw Error('This historical run is missing its load manifest; reconcile the recorded load before closing');
    if(recon.hasVariance)throw Error('Resolve the stock variance before closing this run');
    const pending=(await readRecords(s.FieldSale,{dispatch_id:run.id})).some(sale=>sale.stock_moved_at&&sale.status!=='approved_posted');
    if(pending)throw Error('Resolve stock-moved supplies awaiting accounting before closing this run');
    if((await readRecords(s.SpoilageRecord,{dispatch_id:run.id,record_type:'field_expired_return'})).some(r=>!r.return_received_at))throw Error('Receive the expired customer collections into warehouse quarantine before closing this run');
    await s.Dispatch.update(run.id,{status:'completed',closed_by:user.id,closed_at:new Date().toISOString()});
    await audit(svc,{action:'close_dispatch',module:'distribution',entityType:'Dispatch',entityId:run.id,userId:user.id,description:`Closed ${run.dispatch_number} after stock reconciliation`});return {closed:true};
  }
  if(body.action!=='recoverLegacyCustody')throw Error('Unknown Distribution control action');
  if(!Array.isArray(body.lines)||!body.lines.length||body.lines.length>1000||body.lines.some(r=>!r||typeof r.quantity==='boolean'||!Number.isFinite(Number(r.quantity))||round3(r.quantity)<=0))throw Error('Choose positive quantities of distinct finished products to recover');
  const key=keyOf(user,body),documentId='LEGACY-'+key,snapshot=JSON.stringify([body.warehouseId,body.toWarehouseId,body.lines,String(body.reason || '').slice(0,1000)]);
  const prior=await readRecords(s.StockMovement,{document_type:'CustodyReturn',document_id:documentId});
  if(prior.length){if(prior.some(m=>m.legacy_return_payload!==snapshot))throw Error('This legacy return was already recorded with different details');return {reused:true,returnRef:documentId};}
  const source=await s.Warehouse.get(body.warehouseId),destination=await s.Warehouse.get(body.toWarehouseId);
  if(!source||source.warehouse_type!=='commercial_custody'||source.employee_delivery_custody||!destination||destination.is_active===false||!storage.includes(destination.warehouse_type)||source.id===destination.id)throw Error('Choose the old custody location and a finished-goods receiving warehouse');
  const products=await byIds(s.Product,'id',(body.lines || []).map(r=>r.product_id)),balances=await readRecords(s.StockBalance,{warehouse_id:source.id});
  const checked=validateCustodyLines(body.lines,products,balances,false,today());
  for(const {product,quantity} of checked)await stockTransfer(svc,{productId:product.id,productName:product.name,fromWarehouseId:source.id,toWarehouseId:destination.id,toWarehouseName:destination.name,quantity,movementType:'commercial_return',documentType:'CustodyReturn',documentId,movementDate:today(),reason:String(body.reason || 'Legacy custody recovered into Distribution').slice(0,1000)});
  const movements=await readRecords(s.StockMovement,{document_type:'CustodyReturn',document_id:documentId});for(const m of movements)await s.StockMovement.update(m.id,{legacy_return_payload:snapshot});
  await audit(svc,{action:'recover_legacy_custody',module:'distribution',entityType:'Warehouse',entityId:source.id,userId:user.id,description:`Recovered ${checked.length} products from ${source.name} to ${destination.name}`});return {returnRef:documentId};
}
