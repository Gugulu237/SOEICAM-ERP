import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,date} from './helpers/commercial-supply.mjs';
import {outletAction} from '../src/server/domain/outlet-workspace.js';
import {loadOutletStock} from '../src/server/domain/outlet-stock.js';

function setup(){
  const f=fixture(),h={id:'host',role:'hotesse',status:'active',full_name:'Rose'},u={id:'host-login',role:'user'},gm={id:'gm',role:'admin'};
  const past=n=>new Date(Date.parse(date+'T12:00:00Z')-86400000*n).toISOString().slice(0,10);
  const point={id:'point',customer_id:'customer-a',assigned_hotesse_ids:[h.id],is_active:true,name:'Branch A',
    hotesse_assignment_periods:[{employee_id:h.id,start_date:past(5),end_date:null}]};
  f.tables.CustomerLocation.push(point);f.tables.Employee.push(h);
  f.tables.FieldSale.push({id:'supply',customer_id:point.customer_id,location_id:point.id,status:'approved_posted',transaction_date:past(5)});
  f.tables.FieldSaleLine.push({field_sale_id:'supply',product_id:'product-a',quantity:20,unit:'ea'});
  Object.assign(f.tables.Product[0],{selling_price:500,size:'330 g',flavor:'Strawberry'});
  const staffClient={...f.client,auth:{staff:async()=>h}},managerClient={...f.client,entities:{Employee:{filter:async()=>[]}}};
  const act=(action,args={})=>outletAction(staffClient,u,{action,locationId:point.id,requestKey:crypto.randomUUID(),...args});
  const review=(action,r,args={})=>outletAction(managerClient,gm,{action,reportId:r.id,revision:r.revision,requestKey:crypto.randomUUID(),...args});
  const line=(sold,closing)=>({product_id:'product-a',sold_quantity:sold,quantity:closing,damaged_quantity:0});
  return {...f,point,past,act,review,line};
}

test('draft, return, correction and reconfirmation preserve priced quantities, sources and immutable old approvals',async()=>{
  const f=setup(),day=f.past(2),before=structuredClone(f.tables),draftRequest=crypto.randomUUID();
  let data=await f.act('prepareOutletVisit',{visitDate:day});assert.equal(data.products[0].retail_price,500);assert.equal(data.deliveries[0].lines[0].quantity,20);
  const draftBody={visitDate:day,snapshotKey:data.snapshotKey,lines:[f.line(3,'')],requestKey:draftRequest};
  const {report:draft}=await f.act('saveOutletVisitDraft',draftBody);
  assert.equal(draft.status,'draft');assert.equal(draft.lines[0].quantity,null);
  assert.equal((await f.act('saveOutletVisitDraft',draftBody)).reused,true);
  await assert.rejects(f.act('saveOutletVisitDraft',{...draftBody,visitDate:f.past(1)}),/reference/);
  assert.equal((await loadOutletStock(f.client.asServiceRole,f.point,day)).daily_report_submitted,false);
  f.tables.Product[0].selling_price=700;
  data=await f.act('prepareOutletVisit',{visitDate:day});assert.equal(data.products[0].retail_price,500);assert.equal(data.report.id,draft.id);
  const earlier={visitDate:day,reportId:draft.id,revision:draft.revision,snapshotKey:data.snapshotKey,lines:[f.line(3,17)]};
  const {report:submitted}=await f.act('submitOutletVisit',earlier);
  assert.equal(submitted.status,'submitted');assert.equal(submitted.sales_total,1500);assert.equal(submitted.lines[0].flavor,'Strawberry');assert.equal(submitted.lines[0].delivered_to_branch_quantity,20);
  await assert.rejects(f.act('saveOutletVisitDraft',earlier),/changed/);
  await assert.rejects(f.review('returnOutletVisit',submitted),/reason/);
  const {report:returned}=await f.review('returnOutletVisit',submitted,{notes:'Count one more time'});
  assert.equal(returned.return_reason,'Count one more time');
  const revised=(await f.act('submitOutletVisit',{...earlier,revision:returned.revision,lines:[f.line(4,16)]})).report;
  const confirmKey=crypto.randomUUID();
  const {report:confirmed}=await f.review('reviewOutletVisit',revised,{requestKey:confirmKey});assert.equal(confirmed.sales_total,2000);
  assert.equal((await f.review('reviewOutletVisit',revised,{requestKey:confirmKey})).reused,true);
  await assert.rejects(f.act('submitOutletVisit',{...earlier,revision:confirmed.revision,lines:[f.line(5,15)]}),/Explain/);
  const correction=(await f.act('submitOutletVisit',{...earlier,revision:confirmed.revision,lines:[f.line(5,15)],correctionReason:'Recounted units'})).report;
  assert.equal(correction.last_confirmed.sales_total,2000);assert.equal(correction.status,'submitted');
  await assert.rejects(f.review('reviewOutletVisit',revised),/changed/);
  const final=(await f.review('reviewOutletVisit',correction)).report;
  assert.equal(final.sales_total,2500);assert.equal(final.last_confirmed.sales_total,2500);
  assert.deepEqual(final.revision_history.map(e=>e.action),['save_draft','submit','return','submit','confirm','submit','confirm']);
  assert.equal(final.revision_history[5].before.sales_total,2000);assert.equal(final.revision_history[5].actor_id,'host-login');assert.equal(final.revision_history[6].actor_id,'gm');
  assert.equal(f.tables.OutletVisit.length,1);
  for(const name of ['StockBalance','StockMovement','FieldSale','FieldSaleLine','Payment','JournalEntry'])assert.deepEqual(f.tables[name],before[name],name);
});

test('backdating checks assignment, ERP prices and later sales; earlier corrections carry forward through later retail movement',async()=>{
  const f=setup(),day=f.past(3),later=f.past(2);
  await assert.rejects(f.act('prepareOutletVisit',{visitDate:f.past(6)}),/not assigned/);
  await assert.rejects(f.act('prepareOutletVisit',{visitDate:'2099-01-01'}),/valid reporting date/);
  await assert.rejects(f.act('submitOutletVisit',{visitDate:day,lines:[{...f.line(1,19),observed_price:999}]}),/ERP price/);
  const previous={id:'later',employee_id:'host',location_id:f.point.id,visit_date:later,report_type:'retail_sale',lines:[{product_id:'product-a',sold_quantity:4,quantity:16,cumulative_supplied:20}]};
  f.tables.OutletVisit.push(previous);
  await assert.rejects(f.act('submitOutletVisit',{visitDate:day,lines:[f.line(19,1)]}),/Later sales exceed/);
  await f.act('submitOutletVisit',{visitDate:day,lines:[f.line(3,17)]});
  assert.equal((await loadOutletStock(f.client.asServiceRole,f.point,date)).products[0].opening_quantity,13);
  f.point.assigned_hotesse_ids=[];f.point.hotesse_assignment_periods[0].end_date=date;
  await assert.rejects(f.act('prepareOutletVisit',{visitDate:day}),/not assigned/);
});

test('reassigned reporter can correct only their own frozen report even when reassigned during the reporting day',async()=>{
  const f=setup(),day=date;
  const original=(await f.act('submitOutletVisit',{visitDate:day,lines:[f.line(3,17)]})).report;
  f.point.assigned_hotesse_ids=['new-worker'];f.point.hotesse_assignment_periods[0].end_date=day;
  f.tables.FieldSale.push({id:'after-reassignment',customer_id:f.point.customer_id,location_id:f.point.id,status:'approved_posted',transaction_date:day});
  f.tables.FieldSaleLine.push({field_sale_id:'after-reassignment',product_id:'product-a',quantity:75,unit:'ea'});
  const returned=(await f.review('returnOutletVisit',original,{notes:'Recount the cups from the original shift'})).report;
  await assert.rejects(f.act('prepareOutletVisit',{visitDate:day}),/not assigned/);
  for(const input of [{reportId:'someone-else'},{reportId:original.id,visitDate:f.past(1)},{reportId:original.id,locationId:'another'}]){
    await assert.rejects(f.act('prepareOutletVisit',{visitDate:day,...input}),/not assigned/);
  }
  const archived=await f.act('prepareOutletVisit',{visitDate:day,reportId:original.id});
  assert.equal(archived.historicalOnly,true);assert.deepEqual(archived.deliveries,[]);
  assert.equal(archived.products[0].supplied_quantity,20);assert.equal(archived.products[0].opening_quantity,20);
  const next=(await f.act('submitOutletVisit',{visitDate:day,reportId:original.id,revision:returned.revision,snapshotKey:archived.snapshotKey,lines:[f.line(4,16)]})).report;
  assert.equal(next.sales_total,2000);assert.equal(next.lines[0].delivered_to_branch_quantity,20);
  const confirmed=(await f.review('reviewOutletVisit',next)).report;
  assert.equal(confirmed.reviewed_by,'gm');assert.equal(confirmed.employee_id,'host');
});
