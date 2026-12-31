import test from 'node:test';
import assert from 'node:assert/strict';
import {customerProfileActivity} from '../src/server/domain/customer-profile-activity.js';
import {matches} from './helpers/commercial-supply.mjs';

const day='2025-02-10', period={from:day,to:day};
function setup(role='admin') {
  const makeBranch=(id,name)=>({id,parent_id:'hq',business_name:name,address:name+' address',is_active:true});
  const inv=(id,customer_id,location_id,total,balance)=>({id,customer_id,location_id,total,balance,payment_type:'credit',status:'posted',invoice_date:day,journal_id:'j'+id});
  const invoices=[inv('shared','hq','east',400,150),{...inv('direct','west','',250,0),status:'paid'},{...inv('other-day','west','',900,900),invoice_date:'2025-02-09'}];
  const order=(id,customer_id,location_id)=>({id,customer_id,location_id,status:'partially_delivered',delivery_date:day,order_number:id});
  const report=(id,c,p,status,amount)=>({id,customer_id:c,location_id:p,report_type:'daily_sales',visit_date:day,status,sales_total:amount,...(status==='reviewed'&&{reviewed_at:day+'T20:00:00Z',reviewed_by:'reviewer'}),
    lines:[{product_name:'Yogurt',sold_quantity:1,observed_price:amount,sales_value:amount,quantity:3,unit:'cups'}],
    commission_allocations:[{employee_id:'private staff',amount:735}],request_fingerprint:'private token'});
  const rows={
    Customer:[{id:'hq',business_name:'Company'},makeBranch('east','Jouvence'),makeBranch('west','Coron')],
    CustomerLocation:[
      {id:'primary',name:'Jouvence account',customer_id:'east',customer_reporting_point:true,assigned_hotesse_ids:['hostess']},
      {id:'kiosk',name:'Jouvence kiosk',customer_id:'east',assigned_hotesse_ids:['other']},
      {id:'west-point',name:'Coron shop',customer_id:'west',assigned_hotesse_ids:['other']}],
    Employee:[{id:'hostess',role:'hotesse',status:'active',full_name:'Alice',base_salary:30000},{id:'other',status:'active',full_name:'Diane',base_salary:40000}],
    Product:[{id:'y',name:'Yogurt',inventory_type:'finished_product',unit_of_measure:'cups'}],
    OutletVisit:[report('confirmed','east','primary','reviewed',600),report('pending','east','primary','submitted',1000),report('kiosk-report','east','kiosk','reviewed',900),report('west-report','west','west-point','reviewed',400)],
    SalesOrder:[order('east-order','hq','east'),order('kiosk-order','east','kiosk'),order('west-order','west','west-point')],
    SalesOrderLine:['east-order','kiosk-order','west-order'].map((order_id,i)=>({id:'l'+i,order_id,product_id:'y',delivered_quantity:i+2,quantity:100,unit:'cups'})),
    Invoice:invoices, JournalEntry:invoices.map(i=>({id:i.journal_id,status:'posted',source_document_type:'Invoice',source_document_id:i.id})),
    FieldSale:[],SpoilageRecord:[],StockMovement:[],FieldSaleLine:[],
  };
  const testMatch=(r,q)=>Object.entries(q).every(([k,v])=>k==='$or'?v.some(x=>testMatch(r,x)):k==='$and'?v.every(x=>testMatch(r,x)):matches(r,{[k]:v}));
  const entities=new Proxy({},{get:(_,name)=>({
    get:async id=>rows[name]?.find(r=>r.id===id),
    count:async()=>0,
    filter:async (q,sort,limit=200,skip=0)=>(rows[name]||[]).filter(r=>testMatch(r,q)).slice(skip,skip+limit),
  })});
  const employee=role==='admin'?null:{id:role==='hotesse'?'hostess':'agent',role,status:'active'};
  const client={auth:{assertModule(module){assert.equal(module,'customers');},me:async()=>({id:'login',role:role==='admin'?'admin':'user'}),staff:async()=>employee},entities,asServiceRole:{entities}};
  return {rows,client};
}

test('one reporting period reconciles branch and group sales, posted balances, actual deliveries and confirmed retail separately',async()=>{
  const {client,rows}=setup();
  rows.OutletVisit.push({...rows.OutletVisit[0],id:'before',visit_date:'2025-02-09'});
  const group=await customerProfileActivity(client,'hq',period);
  assert.deepEqual(group.totals,{confirmed_retail:1900,deliveries:3,sales:650,outstanding:150});
  assert.equal(group.finance.sales.length,2);
  assert.deepEqual(group.finance.invoices.map(i=>[i.id,i.status,i.balance]).sort(),[['direct','paid',0],['shared','posted',150]]);
  assert.equal(group.finance.invoices.reduce((n,r)=>n+r.balance,0),group.totals.outstanding);
  assert.deepEqual(group.deliveries.flatMap(d=>d.lines.map(l=>l.quantity)).sort(),[2,3,4]);
  assert.deepEqual(group.delivered_products,[{id:'y',name:'Yogurt',unit:'cups',quantity:9}]);
  assert.equal(group.branches.length,3);
  const east=await customerProfileActivity(client,'east',period),west=await customerProfileActivity(client,'west',period);
  for(const field of Object.keys(group.totals))assert.equal(east.totals[field]+west.totals[field],group.totals[field]);
  assert.equal(east.finance.sales[0].customer_id,'east');
  assert.equal(east.daily.find(r=>r.id==='pending').confirmed,false);
  assert.doesNotMatch(JSON.stringify(group),/commission_allocations|private token|base_salary|private staff/);
  await assert.rejects(()=>customerProfileActivity(client,'hq',{from:'2025-02-30'}),e=>e.status===400);
});

test('corrections keep the last confirmed lines until review and unconfirmed historical prices stay outside confirmed totals',async()=>{
  const {client,rows}=setup();
  const [daily]=rows.OutletVisit;
  const approved={...daily};
  Object.assign(daily,{status:'submitted',sales_total:700,lines:[{...daily.lines[0],observed_price:700,sales_value:700}],last_confirmed:approved});
  rows.OutletVisit.push({...approved,id:'broken',lines:[{...approved.lines[0],observed_price:null,sales_value:null}]});
  const report=await customerProfileActivity(client,'east',{...period,locationId:'primary'});
  assert.equal(report.totals.confirmed_retail,600);
  const correction=report.daily.find(r=>r.id==='confirmed');
  assert.equal(correction.previous_confirmation,true);
  assert.equal(correction.lines[0].amount,600);
  assert.equal(report.daily.find(r=>r.id==='broken').amount,null);
});

test('a hôtesse can read an assigned branch and its HQ-billed deliveries without seeing unassigned shops, staff or financial data',async()=>{
  const {client,rows}=setup('hotesse');
  const data=await customerProfileActivity(client,'hq',period);
  assert.deepEqual(data.totals,{confirmed_retail:600,deliveries:1});
  assert.equal(data.finance,null);
  assert.deepEqual(data.branches.map(b=>b.id),['east']);
  assert.deepEqual(data.branches[0].points[0].staff,['Alice']);
  assert.equal(data.deliveries[0].reference,'east-order');
  assert.doesNotMatch(JSON.stringify(data),/Coron|kiosk|Diane|commission_allocations|private token|base_salary/);
  assert.deepEqual((await customerProfileActivity(client,'east',{...period,locationId:'primary'})).totals,data.totals);
  for(const [customer,locationId] of [['east','kiosk'],['hq','west-point'],['west','']]) {
    await assert.rejects(()=>customerProfileActivity(client,customer,{...period,locationId}),e=>e.status===404);
  }
  const coworker={...rows.OutletVisit[0],employee_id:'other',employee_name:'Other closer'};
  rows.OutletVisit.push({...coworker,id:'coworker-draft',status:'draft'},{...coworker,id:'coworker-submitted',status:'submitted'},
    {...coworker,id:'coworker-returned',status:'returned',review_notes:'private return reason'},
    {...coworker,id:'correcting',status:'submitted',last_confirmed:{...coworker},lines:[{product_name:'Private proposed change'}]},
    {...rows.OutletVisit[1],id:'own-submitted',employee_id:'hostess'});
  const privateScope=await customerProfileActivity(client,'east',{...period,locationId:'primary'});
  assert.ok(privateScope.daily.some(r=>r.id==='own-submitted'));
  assert.doesNotMatch(JSON.stringify(privateScope),/coworker-draft|coworker-submitted|coworker-returned|private return reason|Private proposed change/);
  const published=privateScope.daily.find(r=>r.id==='correcting');
  assert.equal(published.status,'reviewed');assert.equal(published.previous_confirmation,false);
  rows.CustomerLocation[0].assigned_hotesse_ids=[];
  await assert.rejects(()=>customerProfileActivity(client,'east',period),e=>e.status===404);
});

test('a commercial portfolio excludes unrelated branches including central invoices delivered there',async()=>{
  const {client,rows}=setup('commercial');
  rows.Customer[0].salesperson_id='agent'; rows.Customer[1].acquired_by_id='agent';
  const data=await customerProfileActivity(client,'hq',period);
  assert.deepEqual(data.branches.map(b=>b.id),['hq','east']);
  assert.equal(data.totals.confirmed_retail,1500);
  assert.ok(!data.daily.some(r=>r.id==='pending'));
  assert.doesNotMatch(JSON.stringify(data),/Coron|west-order|base_salary/);
  await assert.rejects(()=>customerProfileActivity(client,'west',period),e=>e.status===404);
});
