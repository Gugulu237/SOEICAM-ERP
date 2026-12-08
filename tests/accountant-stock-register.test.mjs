import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,user} from './helpers/cashier.mjs';
import {accountantStockRegister} from '../src/server/domain/accountant-stock-register.js';
import {FEATURE_AUTHORITY} from '../src/server/domain/roles.js';
import {build} from 'esbuild';

test('recent register authenticates the accountant before reading any audit evidence',async()=>{
  const f=await fixture();
  let reads=0;
  f.entities.AuditLog.filter=async()=>{++reads;return [];};
  await assert.rejects(accountantStockRegister(f.client,user));
  await f.entities.Employee.update('cashier',{role:'warehouse_manager',assigned_role:'supply_chain_manager',allowed_modules:['accounting']});
  await assert.rejects(accountantStockRegister(f.client,user));
  await f.entities.Employee.update('cashier',{assigned_role:'accountant',allowed_modules:['accounting']});
  f.client.auth.assertModule=()=>{throw Object.assign(Error('Module denied'),{status:403});};
  await assert.rejects(accountantStockRegister(f.client,user),{status:403});
  assert.equal(reads,0);
});

test('verified company receipts only, in most-recent-entry order; a bad receipt withholds values and links',async()=>{
  const f=await fixture(),filter=f.entities.AuditLog.filter;
  await f.entities.Employee.update('cashier',{role:'warehouse_manager',assigned_role:'accountant',allowed_modules:['accounting']});
  const add=(id,kind,source='server_verified')=>f.rows.AuditLog.push({
    id,entity_id:id,audit_source:source,user_id:'posted-by',created_date:id,
    [kind==='return'?'outlet_expiry_date':'central_degustation_date']:id==='event-01'?'2026-10-31':id==='event-12'?'2026-12-01':'2026-11-15',
    ...(kind==='return'?{action:'record_outlet_expiry_receipt',entity_type:'OutletExpiryReceipt',module:'outlet_expiry',
      outlet_expiry_proof:{record:{expired_loss:900,journal_id:'unsafe-link'}}}:
      {action:'record_central_degustation',entity_type:'StockMovement',module:'inventory',central_degustation_record:{cost:500}}),
  });
  for(let i=1;i<=12;i++)add('event-'+String(i).padStart(2,'0'),i%2?'tasting':'return');
  add('event-99','return','client');
  f.rows.AuditLog.push({id:'event-98',created_date:'event-98',action:'other',module:'inventory',audit_source:'server_verified'});
  let queries=0;
  f.entities.AuditLog.filter=async(query,order,limit,skip=0)=>{
    ++queries;assert.equal(order,'-created_date');assert.equal(limit,9);
    return (await filter(query)).sort((a,b)=>b.created_date.localeCompare(a.created_date)).slice(skip,skip+limit);
  };
  const {records}=await accountantStockRegister(f.client,user,{limit:10000});
  assert.equal(queries,1);
  assert.deepEqual(records.map(r=>r.id),['event-12','event-11','event-10','event-09','event-08','event-07','event-06','event-05']);
  for(const row of records){
    assert.equal(row.needs_review,true);
    assert.deepEqual(Object.keys(row).sort(),['id','kind','needs_review']);
  }
  const period={from:'2026-11-15',to:'2026-11-15'};
  const first=await accountantStockRegister(f.client,user,period);
  assert.deepEqual(first.records.map(row=>row.id),['event-11','event-10','event-09','event-08','event-07','event-06','event-05','event-04']);
  assert.equal(first.hasMore,true);
  const second=await accountantStockRegister(f.client,user,{...period,page:1});
  assert.deepEqual(second.records.map(row=>row.id),['event-03','event-02']);
  assert.equal(second.hasMore,false);
  await assert.rejects(accountantStockRegister(f.client,user,{from:'2026-12-01',to:'2026-11-15'}));
  await assert.rejects(accountantStockRegister(f.client,user,{page:-1}));
  f.entities.AuditLog.filter=()=>Promise.reject(Error('Connection refused'));
  await assert.rejects(accountantStockRegister(f.client,user),/Connection refused/);
});

test('generic spoilage reads and totals omit receipt costs unless the principal has accountant access',async()=>{
  const {entities}=await fixture(),store=entities.SpoilageRecord;
  await store.deleteMany({});
  await store.create({reason:'ordinary spoilage',original_cost:20}); // historical rows may have no record_type
  const receipt=await store.create({record_type:'outlet_expiry_receipt',outlet_expiry_receipt_id:'receipt',original_cost:400});
  const delivery=await store.create({record_type:'outlet_replacement_delivery',outlet_replacement_batch_id:'batch',original_cost:120});
  store.count=async query=>(await store.filter(query)).length;
  store.aggregate=async({query})=>(await store.filter(query)).reduce((sum,row)=>sum+row.original_cost,0);
  const output=await build({entryPoints:['src/server/entity-api.js'],bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'receipt-read-scope',setup(b){
    b.onResolve({filter:/^server-only$/},()=>({path:'empty',namespace:'receipt'}));
    b.onResolve({filter:/^\.\/entities\.js$/},()=>({path:'entities',namespace:'receipt'}));
    b.onResolve({filter:/^\.\/db\.js$/},()=>({path:'db',namespace:'receipt'}));
    b.onLoad({filter:/.*/,namespace:'receipt'},({path})=>({contents:path==='empty'?'':path==='db'?'export const database=()=>{},transaction=fn=>fn();':'export const serviceEntities=globalThis.__receiptScopeStores,entityStore=name=>serviceEntities[name];'}));
  }}]});
  globalThis.__receiptScopeStores=entities;
  try{
    const {entityOperation}=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
    const staff=(role,changes={})=>({user,role,employee:{id:'staff',user_id:user.id,status:'active',role,allowed_modules:['quality','accounting'],...changes}});
    const delegated=staff('employee');
    delegated.user={...user,[FEATURE_AUTHORITY]:{module:'quality',role:'admin'}};delegated.role='admin';
    for(const ctx of [staff('employee'),staff('production_manager'),staff('warehouse_manager',{assigned_role:'supply_chain_manager'}),
      staff('warehouse_manager',{assigned_role:'accountant',allowed_modules:['quality']}),staff('warehouse_manager',{user_id:'other'}),delegated]){
      const read=(op,...args)=>entityOperation(ctx,'SpoilageRecord',op,args);
      assert.equal(await read('get',receipt.id),null);
      assert.equal(await read('get',delivery.id),null);
      assert.equal(await read('count',{record_type:'outlet_replacement_delivery'}),0);
      assert.deepEqual(await read('filter',{record_type:'outlet_expiry_receipt'}),[]);
      assert.equal((await read('list')).length,1);
      assert.equal(await read('count',{id:receipt.id}),0);
      assert.equal(await read('aggregate',{query:{}}),20);
    }
    for(const ctx of [staff('warehouse_manager',{assigned_role:'accountant'}),{user:{id:'gm',role:'admin'},role:'admin'}]){
      assert.equal((await entityOperation(ctx,'SpoilageRecord','get',[receipt.id])).id,receipt.id);
      assert.equal((await entityOperation(ctx,'SpoilageRecord','get',[delivery.id])).id,delivery.id);
      assert.equal(await entityOperation(ctx,'SpoilageRecord','aggregate',[{}]),540);
    }
  }finally{delete globalThis.__receiptScopeStores;}
});
