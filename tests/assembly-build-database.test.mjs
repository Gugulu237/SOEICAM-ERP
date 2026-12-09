import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';
import {businessDate} from '../src/lib/business-date.js';
import {catalogueFromStored,decorateEmployee,validateRoleProfile} from '../src/server/domain/role-catalogue.js';
import {stockOnHandGroups} from '../src/lib/stock-on-hand.js';

// Keep the actual HTTP route, feature authorization, domain workflows, entity
// stores and migration column types. Only session authentication and the remote
// Postgres connection are replaced, so this checks more than JSON fixture rows.
let compiled;
async function runtime(){
  compiled ||= build({stdin:{contents:"export {POST} from './src/app/api/functions/[name]/route.js';export {GET as inventoryOverview} from './src/app/api/inventory/overview/route.js';export {POST as recover} from './src/app/api/inventory/recovery/route.js';export {GET as integrity} from './src/app/api/accounting/integrity/route.js';export {serviceEntities} from './src/server/entities.js';export {entityOperation} from './src/server/entity-api.js';",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'assembly-database',setup(b){
    const mocks={
      'auth.js':"export const authenticateRequest=async()=>globalThis.__assemblyDatabase.context;export const checkOrigin=()=>{};export const apiError=e=>Response.json({error:e.message},{status:e.status||400});",
      'db.js':"export const database=()=>globalThis.__assemblyDatabase.database();export const transaction=fn=>globalThis.__assemblyDatabase.transaction(fn);",
      'files.js':'export const validateReceiptPhotos=async()=>{},validateExpenseReceipt=async()=>{};',
    };
    b.onResolve({filter:/server-only|(?:auth|db|files)\.js$|^@\/server\/(?:auth|db)$/},args=>{
      if(args.path==='server-only')return {path:'empty',namespace:'database-mock'};
      const resolved=args.path.startsWith('@/')?path.resolve('src',args.path.slice(2)+'.js'):path.resolve(path.dirname(args.importer),args.path),name=path.basename(resolved);
      if(resolved===path.resolve('src/server',name)&&mocks[name])return {path:name,namespace:'database-mock'};
    });
    b.onLoad({filter:/.*/,namespace:'database-mock'},args=>({contents:args.path==='empty'?'':mocks[args.path]}));
  }}]}).then(result=>import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64')));
  return compiled;
}

async function fixture(role='production_manager',{openingStock=true}={}){
  const db=new PGlite({parsers:{1700:Number}}),date=businessDate();let current=null;
  const state={queries:[],database:()=>({unsafe:async(sql,params)=>{state.queries.push(sql);state.checkQuery?.(sql,params);return (await (current||db).query(sql,params)).rows;}}),transaction:fn=>current?fn():db.transaction(async tx=>{current=tx;try{return await fn();}finally{current=null;}})};
  globalThis.__assemblyDatabase=state;
  const ddl=await readFile('supabase/migrations/202610170001_erp_schema.sql','utf8');
  await db.exec([...ddl.matchAll(/create table if not exists public\."[^"]+" \([\s\S]*?\);/g)].map(match=>match[0]).join('\n'));
  await db.exec(await readFile('supabase/migrations/202610180004_production_batch_integrity.sql','utf8'));
  const app=await runtime(),s=app.serviceEntities;
  await s.CompanySettings.create({id:'settings',company_name:'Isolated build fixture',next_journal_number:1,next_production_number:1});
  await s.AccountingPeriod.create({name:'Current year',fiscal_year:Number(date.slice(0,4)),period_number:1,start_date:date.slice(0,4)+'-01-01',end_date:date.slice(0,4)+'-12-31',status:'open'});
  await s.Account.create({id:'raw-inventory',account_number:'1310',name:'Materials inventory',account_type:'asset',normal_balance:'debit',balance:openingStock?62400:0,is_active:true,is_posting:true});
  await s.Account.create({id:'finished-inventory',account_number:'1320',name:'Finished inventory',account_type:'asset',normal_balance:'debit',balance:0,is_active:true,is_posting:true});
  await s.Warehouse.create({id:'materials',name:'Company materials',code:'MAT',warehouse_type:'raw_material',is_active:true});
  await s.Warehouse.create({id:'finished',name:'Cold Room',code:'FG',warehouse_type:'cold_room',is_active:true});
  await s.Product.create({id:'milk',sku:'MILK',name:'Milk',inventory_type:'raw_material',configuration_status:'ready',unit_of_measure:'kg',purchase_price:1200,inventory_account_id:'raw-inventory',is_active:true});
  await s.Product.create({id:'cups',sku:'CUPS',name:'Cups',inventory_type:'packaging',configuration_status:'ready',unit_of_measure:'ea',purchase_price:25,inventory_account_id:'raw-inventory',is_active:true});
  await s.Product.create({id:'nature',sku:'NATURE-500',name:'Nature 500g',inventory_type:'assembly',configuration_status:'ready',unit_of_measure:'ea',selling_price:1000,shelf_life_days:14,inventory_account_id:'finished-inventory',is_active:true,components:[
    {component_type:'inventory_part',product_id:'milk',quantity:500,unit:'g',unit_cost:1,cost_source:'registered'},
    {component_type:'inventory_part',product_id:'cups',quantity:1,unit:'ea',unit_cost:20,cost_source:'registered'},
  ]});
  if(openingStock){
    await s.StockBalance.create({id:'milk-lot',product_id:'milk',warehouse_id:'materials',quantity:60,total_value:60000,unit_cost:1000,qc_status:'approved'});
    await s.StockBalance.create({id:'cup-lot',product_id:'cups',warehouse_id:'materials',quantity:120,total_value:2400,unit_cost:20,qc_status:'approved'});
  }
  const user={id:'production-login',role:'user',full_name:'Actual production manager'};
  const employee=await s.Employee.create({id:'production',user_id:user.id,role,full_name:user.full_name,job_title:'Production manager',status:'active'});
  const profile=validateRoleProfile({key:'checked_operator',label:'Checked operator',category:'Operations',template_role:'employee',modules:['manufacturing']});
  const roleCatalogue=catalogueFromStored({roles:{checked_operator:profile}});
  state.context={user,employee:decorateEmployee(user,employee,roleCatalogue),role:role==='production_manager'?'production_manager':'employee',roleCatalogue};
  const invoke=async body=>{
    const response=await app.POST(new Request('http://localhost/api/functions/fieldOps',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),{params:Promise.resolve({name:'fieldOps'})});
    return {status:response.status,data:await response.json()};
  };
  const body={date,batchNumber:'Build-042',warehouseId:'finished',actualMaterials:[{product_id:'milk',quantity:50,unit:'kg'}],rows:[{product_id:'nature',quantity:100}]};
  return {db,s,state,body,invoke};
}

for(const role of ['production_manager','checked_operator'])test(role+' builds through the real request client and SQL stores, receives saleable stock and retries exactly once',async()=>{
  const f=await fixture(role);try{
    const workspace=await f.invoke({action:'assemblyBuildWorkspace'});assert.equal(workspace.status,200,JSON.stringify(workspace.data));assert.equal(workspace.data.can_build,true);
    const checked=await f.invoke({...f.body,action:'previewAssemblyBuild'});assert.equal(checked.status,200,JSON.stringify(checked.data));assert.equal(checked.data.can_build,true);assert.equal(checked.data.inventory_revision,workspace.data.inventory_revision);
    const body={...f.body,action:'postAssemblyBuild',requestKey:crypto.randomUUID(),fingerprint:checked.data.fingerprint};
    const saved=await f.invoke(body);assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.equal((await f.s.StockBalance.get('milk-lot')).quantity,10);assert.equal((await f.s.StockBalance.get('cup-lot')).quantity,20);
    const [finished]=await f.s.StockBalance.filter({product_id:'nature'});assert.equal(finished.quantity,100);assert.equal(finished.qc_status,'approved');assert.equal(finished.total_value,52000);
    const order=await f.s.ProductionOrder.get(saved.data.orders[0].id);assert.equal(order.status,'released');assert.equal(order.created_by,'production-login');assert.ok(await f.s.Recipe.get(order.recipe_id));
    assert.equal((await f.s.Account.get('raw-inventory')).balance,10400);assert.equal((await f.s.Account.get('finished-inventory')).balance,52000);
    const retry=await f.invoke(body);assert.equal(retry.status,200,JSON.stringify(retry.data));assert.equal(retry.data.reused,true);assert.equal((await f.s.ProductionOrder.list()).length,1);assert.equal((await f.s.JournalEntry.list()).length,1);
    // Sales sees the finished stock through its real endpoint. Only the fixture
    // session becomes GM; the production record retains the real operator.
    f.state.context={...f.state.context,user:{id:'gm',role:'admin'},employee:null,role:'admin'};
    const sales=await f.invoke({action:'salesOrderStock',sourceType:'company',date:f.body.date});assert.equal(sales.status,200,JSON.stringify(sales.data));assert.equal(sales.data.products.find(p=>p.id==='nature').available,100);
  }finally{delete globalThis.__assemblyDatabase;await f.db.close();}
});


test('actual milk and output-based cups and stickers reconcile SQL stock, costs, audit and retries',async()=>{
 const f=await fixture();try{
  const template=await f.s.Product.get('nature');
  await f.s.Product.create({id:'stickers',sku:'STICKERS',name:'Plain 500g label',inventory_type:'raw_material',material_group:'Packaging',configuration_status:'ready',unit_of_measure:'ea',purchase_price:3,inventory_account_id:'raw-inventory',is_active:true});
  await f.s.StockBalance.create({id:'sticker-lot',product_id:'stickers',warehouse_id:'materials',quantity:100,total_value:300,unit_cost:3,qc_status:'approved'});
  await f.s.Account.update('raw-inventory',{balance:62700});
  await f.s.Product.update('nature',{components:[...template.components,{component_type:'inventory_part',product_id:'stickers',quantity:1,unit:'ea',unit_cost:3,cost_source:'registered'}]});
  const workspace=await f.invoke({action:'assemblyBuildWorkspace'});assert.equal(workspace.status,200,JSON.stringify(workspace.data));assert.equal(workspace.data.materials.some(row=>row.id==='stickers'),false);
  const input={...f.body,rows:[{product_id:'nature',quantity:30}],actualMaterials:[{product_id:'milk',quantity:12000,unit:'g'}]};
  const preview=await f.invoke({...input,action:'previewAssemblyBuild'});assert.equal(preview.status,200,JSON.stringify(preview.data));assert.equal(preview.data.can_build,true);
  const byId=new Map(preview.data.materials.map(row=>[row.product_id,row]));
  assert.equal(byId.get('milk').required,12);assert.equal(byId.get('milk').consumption_method,'actual');
  for(const id of ['cups','stickers']){assert.equal(byId.get(id).required,30);assert.equal(byId.get(id).consumption_method,'automatic_packaging');}
  assert.equal(preview.data.total_cost,12690);
  const post={...input,action:'postAssemblyBuild',requestKey:crypto.randomUUID(),fingerprint:preview.data.fingerprint};
  const stale=await f.invoke({...post,actualMaterials:[{product_id:'milk',quantity:13,unit:'kg'}]});assert.equal(stale.status,400);assert.match(stale.data.error,/changed/);assert.equal((await f.s.JournalEntry.list()).length,0);assert.equal((await f.s.StockBalance.get('milk-lot')).quantity,60);
  const saved=await f.invoke(post);assert.equal(saved.status,200,JSON.stringify(saved.data));
  assert.deepEqual([(await f.s.StockBalance.get('milk-lot')).quantity,(await f.s.StockBalance.get('cup-lot')).quantity,(await f.s.StockBalance.get('sticker-lot')).quantity],[48,90,70]);
  const order=await f.s.ProductionOrder.get(saved.data.orders[0].id),materials=await f.s.ProductionMaterial.filter({production_order_id:order.id});
  const milk=materials.find(row=>row.material_id==='milk');assert.equal(milk.standard_quantity,15);assert.equal(milk.consumed_quantity,12);assert.equal(milk.total_cost,12000);assert.equal(milk.assembly_build_consumption_method,'actual');
  assert.equal(order.assembly_build_components.find(row=>row.product_id==='milk').quantity,0.4);assert.equal(order.assembly_build_template_components.find(row=>row.product_id==='milk').quantity,500);
  const [lot]=await f.s.StockBalance.filter({production_order_id:order.id});assert.deepEqual([lot.quantity,lot.total_value,lot.unit_cost],[30,12690,423]);
  assert.deepEqual([(await f.s.Account.get('raw-inventory')).balance,(await f.s.Account.get('finished-inventory')).balance],[50010,12690]);
  const journalLines=await f.s.JournalLine.filter({journal_id:saved.data.journal_id});assert.equal(journalLines.reduce((total,row)=>total+row.debit-row.credit,0),0);
  const audit=await f.s.AuditLog.get(saved.data.id);assert.equal(audit.assembly_build_actual_materials[0].quantity,12);assert.equal(audit.assembly_build_actual_materials[0].entered_quantity,12000);
  const movementsBefore=await f.s.StockMovement.list(),balancesBefore=await f.s.StockBalance.list();
  const retried=await f.invoke(post);assert.equal(retried.status,200,JSON.stringify(retried.data));assert.equal(retried.data.reused,true);assert.deepEqual(await f.s.StockMovement.list(),movementsBefore);assert.deepEqual(await f.s.StockBalance.list(),balancesBefore);
 }finally{delete globalThis.__assemblyDatabase;await f.db.close();}
});

test('old assembly requests without actual materials cannot post or move SQL inventory',async()=>{
 const f=await fixture();try{
  const {actualMaterials:_actual,...body}=f.body;void _actual;
  for(const action of ['previewAssemblyBuild','postAssemblyBuild']){
   const response=await f.invoke({...body,action,requestKey:crypto.randomUUID(),fingerprint:'old-review'});assert.equal(response.status,400);assert.match(response.data.error,/actual materials/);
  }
  assert.equal((await f.s.StockBalance.get('milk-lot')).quantity,60);assert.equal((await f.s.JournalEntry.list()).length,0);assert.equal((await f.s.ProductionOrder.list()).length,0);
 }finally{delete globalThis.__assemblyDatabase;await f.db.close();}
});

test('the SQL manufacturing workspace lists raw ingredients only and rejects forged non-raw consumption without writes',async()=>{
 const f=await fixture();try{
  const template={inventory_type:'raw_material',configuration_status:'ready',unit_of_measure:'kg',purchase_price:10,inventory_account_id:'raw-inventory',is_active:true};
  const permitted=['milk'];
  for(const [id,inventory_type] of [['sugar','raw_material'],['flavor','raw_material'],['culture','additive'],['preservative','additive']]){
   await f.s.Product.create({...template,id,sku:id.toUpperCase(),name:id,inventory_type});permitted.push(id);
  }
  const excluded=['nature','cups'];
  for(const inventory_type of ['finished_product','assembly','wip','cleaning','spare_part','consumable','promotional','returned','damaged','expired','service']){
   const id='not-raw-'+inventory_type;await f.s.Product.create({...template,id,sku:id,name:'Milk '+inventory_type,inventory_type});
   await f.s.StockBalance.create({id:id+'-lot',product_id:id,warehouse_id:'materials',quantity:10,total_value:100,unit_cost:10,qc_status:'approved'});excluded.push(id);
  }
  await f.s.Product.create({...template,id:'legacy-labels',sku:'LEGACY-LABELS',name:'Milk labels',material_group:'Packaging'});excluded.push('legacy-labels');
  await f.s.Product.create({...template,id:'raw-service-metadata',sku:'RAW-SERVICE',name:'Milk service',item_type:'service'});excluded.push('raw-service-metadata');
  const workspace=await f.invoke({action:'assemblyBuildWorkspace'});assert.equal(workspace.status,200,JSON.stringify(workspace.data));
  assert.deepEqual(workspace.data.materials.map(material=>material.id).sort(),permitted.sort());
  const checked=await f.invoke({...f.body,action:'previewAssemblyBuild'});assert.equal(checked.status,200,JSON.stringify(checked.data));
  const snapshot=async()=>({balances:await f.s.StockBalance.list(),accounts:await f.s.Account.list(),settings:await f.s.CompanySettings.list(),journals:await f.s.JournalEntry.list(),orders:await f.s.ProductionOrder.list(),movements:await f.s.StockMovement.list(),audits:await f.s.AuditLog.list()});
  const before=await snapshot();
  for(const id of excluded){
   const product=await f.s.Product.get(id),actualMaterials=[...f.body.actualMaterials,{product_id:id,quantity:1,unit:product.unit_of_measure}];
   for(const action of ['previewAssemblyBuild','postAssemblyBuild']){
    const result=await f.invoke({...f.body,actualMaterials,action,requestKey:crypto.randomUUID(),fingerprint:checked.data.fingerprint});assert.equal(result.status,400,id+': '+JSON.stringify(result.data));assert.match(result.data.error,/raw material/i);
   }
  }
  assert.deepEqual(await snapshot(),before);
 }finally{delete globalThis.__assemblyDatabase;await f.db.close();}
});

test('printed batch changes need a fresh preview and different production dates retain their own stock lots', async()=>{
  const f=await fixture();
  try {
    const yesterday=new Date(f.body.date+'T00:00:00Z');yesterday.setUTCDate(yesterday.getUTCDate()-1);
    const firstDate=yesterday.toISOString().slice(0,10);
    const [period]=await f.s.AccountingPeriod.list();
    if(firstDate<period.start_date)await f.s.AccountingPeriod.update(period.id,{start_date:firstDate});
    const first={...f.body,date:firstDate,batchNumber:'Ya-07/01',rows:[{product_id:'nature',quantity:6}],actualMaterials:[{product_id:'milk',quantity:3,unit:'kg'}]};
    const preview=body=>f.invoke({...body,action:'previewAssemblyBuild'});
    const checked=await preview(first);assert.equal(checked.status,200,JSON.stringify(checked.data));
    const post={...first,action:'postAssemblyBuild',requestKey:crypto.randomUUID(),fingerprint:checked.data.fingerprint};
    const snapshot=()=>Promise.all(['StockBalance','StockMovement','ProductionOrder','ProductionMaterial','JournalEntry','JournalLine','AuditLog'].map(table=>f.s[table].list('id')));
    const before=await snapshot();
    const stale=await f.invoke({...post,batchNumber:'Ya-07/99'});
    assert.equal(stale.status,400);assert.match(stale.data.error,/changed|review|refresh/i);assert.deepEqual(await snapshot(),before);
    const saved=await f.invoke(post);assert.equal(saved.status,200,JSON.stringify(saved.data));
    const received=await snapshot();
    const sameKey=await f.invoke({...post,batchNumber:'Ya-07/99'});assert.equal(sameKey.status,400);assert.match(sameKey.data.error,/different|already/i);
    const next={...first,date:f.body.date,batchNumber:'YA-07/01'};
    const repeat=await preview(next);assert.ok([400,409].includes(repeat.status),JSON.stringify(repeat.data));assert.match(repeat.data.error,/batch.*already in use/i);
    assert.deepEqual(await snapshot(),received);
    const competing={...next,batchNumber:'Ya-07/03'};
    const competingPreview=await preview(competing);assert.equal(competingPreview.status,200,JSON.stringify(competingPreview.data));
    const [firstOrder]=await f.s.ProductionOrder.filter({batch_number:first.batchNumber});
    await f.s.ProductionOrder.create({product_id:'nature',recipe_id:firstOrder.recipe_id,planned_output:1,production_date:next.date,batch_number:'YA-07/03',status:'draft'});
    const reserved=await snapshot();
    const duplicate=await f.invoke({...competing,action:'postAssemblyBuild',requestKey:crypto.randomUUID(),fingerprint:competingPreview.data.fingerprint});
    assert.ok([400,409].includes(duplicate.status),JSON.stringify(duplicate.data));assert.match(duplicate.data.error,/batch.*already in use/i);
    assert.deepEqual(await snapshot(),reserved);
    next.batchNumber='Ya-07/02';
    const secondPreview=await preview(next);assert.equal(secondPreview.status,200,JSON.stringify(secondPreview.data));
    const second=await f.invoke({...next,action:'postAssemblyBuild',requestKey:crypto.randomUUID(),fingerprint:secondPreview.data.fingerprint});assert.equal(second.status,200,JSON.stringify(second.data));
    const lots=await f.s.StockBalance.filter({product_id:'nature'},'lot_number');
    assert.deepEqual(lots.map(l=>[l.lot_number,l.quantity,l.expiry_date]),[[first.batchNumber,6,saved.data.orders[0].expiry_date],[next.batchNumber,6,second.data.orders[0].expiry_date]]);
    assert.equal(Date.parse(lots[1].expiry_date)-Date.parse(lots[0].expiry_date),86400000);
  } finally {delete globalThis.__assemblyDatabase;await f.db.close();}
});

test('a twelve-product assembly build batches database work while preserving the full result',async t=>{
 const f=await fixture();try{
  const template=await f.s.Product.get('nature'),rows=[];
  for(let index=0;index<12;index++){const product=await f.s.Product.create({...template,id:'nature-'+index,sku:'NATURE-'+index,name:'Nature size '+index,shelf_life_days:index});rows.push({product_id:product.id,quantity:5});}
  const body={...f.body,actualMaterials:[{product_id:'milk',quantity:30,unit:'kg'}],rows},checked=await f.invoke({...body,action:'previewAssemblyBuild'});assert.equal(checked.status,200,JSON.stringify(checked.data));assert.equal(checked.data.can_build,true);
  f.state.queries=[];
  const result=await f.invoke({...body,action:'postAssemblyBuild',requestKey:crypto.randomUUID(),fingerprint:checked.data.fingerprint});assert.equal(result.status,200,JSON.stringify(result.data));
  const queries=f.state.queries.length;t.diagnostic('Twelve-product build database statements: '+queries);
  assert.equal(result.data.orders.length,12);assert.equal(result.data.total_cost,31200);assert.equal((await f.s.StockBalance.get('milk-lot')).quantity,30);assert.equal((await f.s.StockBalance.get('cup-lot')).quantity,60);
  const finished=await f.s.StockBalance.filter({warehouse_id:'finished'});assert.equal(finished.reduce((sum,row)=>sum+row.quantity,0),60);assert.ok(finished.every(row=>row.qc_status==='approved'));assert.equal((await f.s.ProductionMaterial.list()).length,24);assert.equal((await f.s.RecipeLine.list()).length,24);
  const expiry=new Date(body.date+'T00:00:00Z');expiry.setUTCDate(expiry.getUTCDate()+30);
  const expectedExpiry=expiry.toISOString().slice(0,10);
  assert.ok(result.data.orders.every(o=>o.batch_number===body.batchNumber && o.expiry_date===expectedExpiry));
  const outputs=await f.s.ProductionOrder.filter({batch_number:body.batchNumber});
  assert.equal(outputs.length,12);assert.ok(outputs.every(o=>o.batch_number===body.batchNumber));
  const summary=await f.s.ProductionOrder.aggregate({groupBy:'batch_number',sum:['actual_output']});
  assert.deepEqual(summary.rows.map(r=>[r.batch_number,r.count]),[[body.batchNumber,12]]);
  const receipts=await f.s.StockMovement.filter({movement_type:'production_output'});
  assert.equal(receipts.length,12);
  assert.ok([...finished,...receipts].every(row=>row.lot_number===body.batchNumber && row.expiry_date===expectedExpiry));
  assert.ok(queries<=55,'A complete twelve-product build should take at most 55 database statements, received '+queries);
 }finally{delete globalThis.__assemblyDatabase;await f.db.close();}
});

test('service batch updates preserve metadata, validate IDs and stay unavailable through the generic API',async()=>{
 const f=await fixture();try{
  await f.s.StockBalance.update('milk-lot',{source_note:'Keep original history'});
  const before=await f.s.StockBalance.get('milk-lot');
  const rows=await f.s.StockBalance.bulkUpdate([{id:'milk-lot',quantity:59,created_date:'forged',created_by:'forged',qa_note:'Milk check'},{id:'cup-lot',quantity:119,qa_note:'Cup check'}]);
  assert.deepEqual(rows.map(row=>row.id),['milk-lot','cup-lot']);assert.equal(rows[0].quantity,59);assert.equal(rows[0].qc_status,'approved');assert.equal(rows[0].source_note,'Keep original history');assert.equal(rows[0].qa_note,'Milk check');assert.equal(rows[0].created_by,before.created_by);assert.equal(rows[0].created_date,before.created_date);
  await assert.rejects(f.s.StockBalance.bulkUpdate([{id:'milk-lot',quantity:58},{id:'missing-lot',quantity:0}]),/missing records/);
  assert.equal((await f.s.StockBalance.get('milk-lot')).quantity,59);
  await assert.rejects(f.s.StockBalance.bulkUpdate([{id:'milk-lot',quantity:58},{id:'milk-lot',quantity:57}]),/unique/);
  await assert.rejects(f.s.StockBalance.bulkUpdate([{id:'milk-lot',quantity:58},{id:'cup-lot',total_value:1}]),/same fields/);
  const app=await runtime();await assert.rejects(app.entityOperation(f.state.context,'StockBalance','bulkUpdate',[[{id:'milk-lot',quantity:0}]]),/Unsupported table operation/);
 }finally{delete globalThis.__assemblyDatabase;await f.db.close();}
});

test('service batches span SQL chunks without losing order, typed values or extension fields',async()=>{
 const f=await fixture();try{
  const products=await f.s.Product.bulkCreate(Array.from({length:205},(_,index)=>({id:'batch-product-'+index,sku:'BATCH-'+index,name:'Batch product '+index,inventory_type:'raw_material',purchase_price:1,components:[],qa_original:'keep'})));
  const saved=await f.s.Product.bulkUpdate(products.map((p,index)=>({id:p.id,name:'Updated '+index,purchase_price:index+0.25,is_active:false,components:[{quantity:index+1}],qa_new:index})));
  assert.deepEqual(saved.map(p=>p.id),products.map(p=>p.id));
  for(let index=0;index<saved.length;index++){assert.equal(saved[index].name,'Updated '+index);assert.equal(saved[index].purchase_price,index+0.25);assert.equal(saved[index].is_active,false);assert.equal(saved[index].components[0].quantity,index+1);assert.equal(saved[index].qa_original,'keep');assert.equal(saved[index].qa_new,index);}
 }finally{delete globalThis.__assemblyDatabase;await f.db.close();}
});

test('a late SQL failure rolls back batched stock, recipes, numbering and accounting before the same build retries',async()=>{
 const f=await fixture();try{
  const checked=await f.invoke({...f.body,action:'previewAssemblyBuild'}),body={...f.body,action:'postAssemblyBuild',requestKey:crypto.randomUUID(),fingerprint:checked.data.fingerprint};
  const before=await f.s.CompanySettings.get('settings');
  f.state.checkQuery=(sql,params)=>{if(sql.startsWith('INSERT INTO public."audit_log"')&&params.includes('build_assemblies'))throw Error('Audit write unavailable');};
  const failed=await f.invoke(body);assert.equal(failed.status,400);assert.match(failed.data.error,/Audit write unavailable/);
  assert.equal((await f.s.StockBalance.get('milk-lot')).quantity,60);assert.equal((await f.s.StockBalance.get('cup-lot')).quantity,120);assert.equal((await f.s.StockBalance.filter({product_id:'nature'})).length,0);assert.equal((await f.s.ProductionOrder.list()).length,0);assert.equal((await f.s.Recipe.list()).length,0);assert.equal((await f.s.JournalEntry.list()).length,0);assert.equal((await f.s.Account.get('raw-inventory')).balance,62400);
  const settings=await f.s.CompanySettings.get('settings');assert.equal(settings.next_production_number,before.next_production_number);assert.equal(settings.next_journal_number,before.next_journal_number);
  f.state.checkQuery=null;const saved=await f.invoke(body);assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal((await f.invoke(body)).data.reused,true);assert.equal((await f.s.ProductionOrder.list()).length,1);
 }finally{delete globalThis.__assemblyDatabase;await f.db.close();}
});

async function postedBuildForCorrection(f, overrides = {}) {
  const input = {...f.body, ...overrides};
  const checked = await f.invoke({...input, action:'previewAssemblyBuild'});
  assert.equal(checked.status, 200, JSON.stringify(checked.data));
  const posted = await f.invoke({...input, action:'postAssemblyBuild', requestKey:crypto.randomUUID(), fingerprint:checked.data.fingerprint});
  assert.equal(posted.status, 200, JSON.stringify(posted.data));
  return posted.data;
}

function signInAsGM(f) {
  f.state.context = {...f.state.context, user:{id:'gm',role:'admin',full_name:'General Manager'}, employee:null, role:'admin'};
}

test('the GM can correct an assembly date and every output expiry without reposting stock or journals',async()=>{
  const f=await fixture();
  try{
    const template=await f.s.Product.get('nature');
    await f.s.Product.create({...template,id:'fraise',sku:'FRAISE-500',name:'Fraise 500g'});
    const build=await postedBuildForCorrection(f,{rows:[{product_id:'nature',quantity:50},{product_id:'fraise',quantity:50}]});
    const orderId=build.orders[1].id;
    signInAsGM(f);
    const {data}=await f.invoke({action:'assemblyCorrectionWorkspace',orderId});
    const correction={action:'correctAssemblyBuild',orderId,requestKey:crypto.randomUUID(),revision:data.revision,rows:data.rows,actualMaterials:data.actualMaterials,notes:data.notes,reason:'Production sheet date'};
    const iso=day=>day.toISOString().slice(0,10),yesterday=new Date(f.body.date+'T12:00:00Z');
    yesterday.setUTCDate(yesterday.getUTCDate()-1);
    const productionDate=iso(yesterday);yesterday.setUTCDate(yesterday.getUTCDate()+30);
    for(const invalid of ['2030-02-31','2999-01-01','']){
      assert.equal((await f.invoke({...correction,productionDate:invalid})).status,400);
    }
    const journals=await f.s.JournalEntry.list(),moves=await f.s.StockMovement.list();
    const result=await f.invoke({...correction,productionDate});assert.equal(result.status,200,JSON.stringify(result.data));
    assert.equal((await f.invoke({...correction,productionDate})).data.reused,true);
    assert.deepEqual(await f.s.JournalEntry.list(),journals);assert.deepEqual(await f.s.StockMovement.list(),moves);
    for(const order of build.orders){
      const updated=await f.s.ProductionOrder.get(order.id);
      assert.equal(updated.production_date,productionDate);assert.equal(updated.expiry_date,iso(yesterday));
      const [lot]=await f.s.StockBalance.filter({production_order_id:order.id});
      assert.equal(lot.expiry_date,updated.expiry_date);assert.equal(lot.quantity,50);assert.equal(lot.qc_status,'approved');
    }
    const [audit]=await f.s.AuditLog.filter({action:'correct_assembly_build'});
    assert.equal(audit.assembly_build_correction_before.production_date,f.body.date);
    assert.equal(audit.assembly_build_correction_after.production_date,productionDate);
  }finally{delete globalThis.__assemblyDatabase;await f.db.close();}
});

test('the printed number is required and can be corrected across outputs after stock has moved', async () => {
  const f=await fixture();
  try {
    for(const batchNumber of [undefined,'','   ']){
      for(const action of ['previewAssemblyBuild','postAssemblyBuild']){
        const attempt=await f.invoke({...f.body,action,batchNumber,requestKey:crypto.randomUUID()});
        assert.equal(attempt.status,400);assert.match(attempt.data.error,/printed on the products/);
      }
    }
    const template=await f.s.Product.get('nature');
    await f.s.Product.create({...template,id:'fraise',sku:'FRAISE-500',name:'Fraise 500g'});
    const build=await postedBuildForCorrection(f,{batchNumber:'0001/a+B',rows:[{product_id:'nature',quantity:50},{product_id:'fraise',quantity:50}]});
    const [owner,sibling]=build.orders;
    await f.s.StockMovement.create({product_id:owner.product_id,lot_number:build.batch_number,movement_type:'field_delivery',
      quantity:3,status:'approved',source_warehouse_id:'finished',document_type:'SalesOrder',document_id:'sale',movement_date:f.body.date});
    await f.s.SalesOrder.create({id:'sale',order_number:'SO-001',order_date:f.body.date,customer_id:'customer',customer_name:'Shop',status:'delivered'});
    const [balance]=await f.s.StockBalance.filter({product_id:owner.product_id});
    await f.s.StockBalance.update(balance.id,{quantity:47,total_value:47*balance.unit_cost});
    signInAsGM(f);
    const snapshot=()=>Promise.all(['StockBalance','StockMovement','JournalEntry','JournalLine'].map(table=>f.s[table].list('id')));
    const before=await snapshot();
    const edit=async(batchNumber,revision)=>{
      const {data}=await f.invoke({action:'assemblyCorrectionWorkspace',orderId:sibling.id});
      return {action:'correctAssemblyBuild',orderId:sibling.id,requestKey:crypto.randomUUID(),revision,
        batchNumber,rows:data.rows,actualMaterials:data.actualMaterials,notes:data.notes,reason:'Checked the cups'};
    };
    const middle='00+1:rev A';
    const first=await edit(middle,0);
    const saved=await f.invoke(first);assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.journal_id,'');
    assert.equal((await f.invoke(first)).data.reused,true);
    assert.equal((await f.invoke({...first,batchNumber:'different'})).status,409);
    const printed='#001/B [f]';
    const second=await edit(printed,1);
    const renamed=await f.invoke(second);assert.equal(renamed.status,200,JSON.stringify(renamed.data));
    assert.deepEqual(await snapshot(),before);
    const orders=await f.s.ProductionOrder.filter({batch_number:printed});
    assert.deepEqual(orders.map(o=>o.id).sort(),[owner.id,sibling.id].sort());
    assert.equal((await f.invoke({action:'assemblyBatchHistory',orderId:sibling.id})).data.batch.batch_number,printed);
    for(const number of [build.batch_number,middle,printed]){
      const catalogue=await f.invoke({action:'batchCatalogue',term:number});
      assert.equal(catalogue.status,200,JSON.stringify(catalogue.data));
      assert.deepEqual(catalogue.data.batches.map(b=>b.lot_number),[printed,printed]);
      for(const order of orders){
        const trace=await f.invoke({action:'batchTrace',lotNumber:number,productId:order.product_id});
        assert.equal(trace.status,200,JSON.stringify(trace.data));
        assert.equal(trace.data.lot.lot_number,printed);assert.equal(trace.data.backward.order.id,order.id);
        assert.equal(trace.data.forward.produced,50);
        assert.equal(trace.data.forward.delivered,order.id===owner.id?3:0);
        assert.equal(trace.data.forward.onHand[0].quantity,order.id===owner.id?47:50);
      }
      const duplicate=await f.invoke({...f.body,action:'previewAssemblyBuild',batchNumber:number});
      assert.equal(duplicate.status,400);assert.match(duplicate.data.error,/already in use/);
    }
    const audits=await f.s.AuditLog.filter({action:'correct_assembly_build'});
    assert.ok(audits.some(a=>a.assembly_build_correction_before.batch_number===middle && a.assembly_build_correction_after.batch_number===printed));
    const other=await f.s.ProductionOrder.create({product_id:'nature',recipe_id:orders[0].recipe_id,planned_output:1,production_date:f.body.date,batch_number:'001/Other',status:'draft'});
    const duplicate=await f.invoke(await edit(other.batch_number,2));
    assert.equal(duplicate.status,400);assert.match(duplicate.data.error,/already in use/);
    const adjustment=await edit(printed,2);
    adjustment.rows=adjustment.rows.map(row=>({...row,quantity:49}));
    adjustment.actualMaterials=[{product_id:'milk',quantity:49,unit:'kg'}];
    const adjusted=await f.invoke(adjustment);assert.equal(adjusted.status,200,JSON.stringify(adjusted.data));
    const updatedTrace=await f.invoke({action:'batchTrace',lotNumber:printed,productId:owner.product_id});
    assert.equal(updatedTrace.data.forward.produced,49);
    assert.equal(updatedTrace.data.forward.onHand[0].quantity,46);
  }finally{delete globalThis.__assemblyDatabase;await f.db.close();}
});

test('the assigned accountant can edit a previously posted batch and is recorded as its editor',async()=>{
  const f=await fixture();
  try {
    const build=await postedBuildForCorrection(f);
    const orderId=build.orders[0].id;
    const history={action:'assemblyBatchHistory',orderId},open={action:'assemblyCorrectionWorkspace',orderId};
    const production=f.state.context;
    const user={id:'accounts-login',role:'user',full_name:'Receiving accountant'};
    const employee=await f.s.Employee.create({id:'accounts',user_id:user.id,role:'warehouse_manager',status:'active',job_title:'Accountant',full_name:user.full_name});
    f.state.context={...production,user,employee:decorateEmployee(user,employee,production.roleCatalogue),role:'warehouse_manager'};
    const app=await runtime();
    assert.equal((await app.entityOperation(f.state.context,'ProductionOrder','get',[orderId])).id,orderId);
    assert.equal((await f.invoke(history)).data.batch.can_correct,true);
    const {status,data}=await f.invoke(open);
    assert.equal(status,200,JSON.stringify(data));
    const change={action:'correctAssemblyBuild',orderId,revision:data.revision,requestKey:crypto.randomUUID(),reason:'Count on the signed batch sheet',notes:data.notes,
      batchNumber:'001/B',rows:[{product_id:'nature',quantity:90}],actualMaterials:[{product_id:'milk',quantity:45,unit:'kg'}]};
    const saved=await f.invoke(change);
    assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.equal((await f.invoke(change)).data.reused,true);
    const detail=(await f.invoke(history)).data.batch;
    assert.equal(detail.batch_number,'001/B');
    assert.equal(detail.outputs[0].quantity,90);
    assert.equal(detail.corrected_by,user.full_name);
    assert.equal(detail.posted_by,production.user.full_name);
    assert.equal(detail.correction_reason,change.reason);
    const [lot]=await f.s.StockBalance.filter({production_order_id:orderId});
    assert.equal(lot.quantity,90);
    const audits=await f.s.AuditLog.filter({action:'correct_assembly_build',entity_id:build.id});
    assert.equal(audits.length,1);
    assert.equal(audits[0].user_id,user.id);
    assert.equal((await f.s.JournalEntry.filter({source_document_type:'AssemblyBuildCorrection'})).length,1);
    const supplyEmployee=await f.s.Employee.create({id:'supply',user_id:'supply-login',role:'supply_chain_manager',status:'active',job_title:'Supply Chain Manager',full_name:'Supply manager'});
    const supplyUser={id:supplyEmployee.user_id,role:'user'};
    const supply={...production,user:supplyUser,employee:decorateEmployee(supplyUser,supplyEmployee,production.roleCatalogue),role:'warehouse_manager'};
    for(const other of [production,supply]){
      f.state.context=other;
      assert.equal((await f.invoke(history)).data.batch.can_correct,false);
      assert.equal((await f.invoke(open)).status,403);
      assert.equal((await f.invoke(change)).status,403);
    }
  }finally{delete globalThis.__assemblyDatabase;await f.db.close();}
});

test('GM corrections preserve original evidence and post stock and accounting exactly once', async () => {
  const f = await fixture('checked_operator');
  const {s, state, invoke} = f;
  const tables = ['Product','ProductionOrder','ProductionMaterial','Recipe','RecipeLine','StockBalance','StockMovement','JournalEntry','JournalLine','Account','CompanySettings','AuditLog'];
  const snapshot = () => Promise.all(tables.map(table => s[table].list('id')));
  try {
    const build = await postedBuildForCorrection(f, {notes:'Original paper batch sheet'});
    const orderId = build.orders[0].id;
    const open = {action:'assemblyCorrectionWorkspace', orderId};
    const operator = state.context;
    const originalJournal = await s.JournalEntry.get(build.journal_id);
    const originalLines = await s.JournalLine.filter({journal_id:build.journal_id},'id');
    const originalMovements = await s.StockMovement.filter({document_id:build.id},'id');
    const originalRecord = await s.AuditLog.get(build.id);
    signInAsGM(f);
    const workspace = await invoke(open);
    assert.equal(workspace.status, 200, JSON.stringify(workspace.data));
    assert.equal(workspace.data.buildId, build.id);
    assert.equal(workspace.data.rows[0].quantity, 100);
    assert.equal(workspace.data.actualMaterials[0].quantity, 50);
    const correction = {action:'correctAssemblyBuild', orderId, revision:workspace.data.revision, requestKey:crypto.randomUUID(),
      rows:[{product_id:'nature',quantity:90}], actualMaterials:[{product_id:'milk',quantity:46,unit:'kg'}],
      notes:'Signed sheet checked', reason:'The signed batch sheet shows 90 cups and 46 kg of milk.'};
    const before = await snapshot();
    // Both users can record a new build through manufacturing. Editing posted books is a separate authority.
    const employee = await s.Employee.create({id:'manager',user_id:'manager-login',role:'production_manager',status:'active',full_name:'Production Manager',job_title:'Production Manager'});
    for (const person of [operator, {...operator,user:{id:employee.user_id,role:'user'},employee:decorateEmployee({role:'user'},employee,operator.roleCatalogue),role:'production_manager'}]) {
      state.context = person;
      assert.notEqual((await invoke(open)).status, 200);
      assert.notEqual((await invoke(correction)).status, 200);
    }
    assert.deepEqual(await snapshot(), before);
    signInAsGM(f);
    state.checkQuery = (sql, params) => {
      if (sql.startsWith('INSERT INTO public."audit_log"') && params.includes('correct_assembly_build')) throw Error('Correction audit unavailable');
    };
    const failed = await invoke(correction);
    state.checkQuery = undefined;
    assert.notEqual(failed.status, 200);
    assert.match(failed.data.error, /Correction audit unavailable/);
    assert.deepEqual(await snapshot(), before);

    const posted = await invoke(correction);
    assert.equal(posted.status, 200, JSON.stringify(posted.data));
    assert.notEqual(posted.data.revision, workspace.data.revision);
    const after = await snapshot();
    const retried = await invoke(correction);
    assert.equal(retried.status, 200, JSON.stringify(retried.data));
    assert.equal(retried.data.reused, true);
    assert.notEqual((await invoke({...correction, notes:'Different payload'})).status, 200);
    assert.notEqual((await invoke({...correction, requestKey:crypto.randomUUID()})).status, 200);
    assert.deepEqual(await snapshot(), after);

    const order = await s.ProductionOrder.get(orderId);
    assert.deepEqual([order.actual_output,order.total_material_cost,order.notes,order.batch_number,order.created_by],
      [90,47800,correction.notes,build.batch_number,originalRecord.user_id]);
    const materials = await s.ProductionMaterial.filter({production_order_id:orderId});
    assert.deepEqual(materials.map(row => [row.material_id,row.consumed_quantity,row.total_cost]).sort(),
      [['cups',90,1800],['milk',46,46000]]);
    const [finished] = await s.StockBalance.filter({production_order_id:orderId});
    assert.deepEqual([finished.quantity,finished.total_value,finished.expiry_date], [90,47800,build.expiry_date]);
    for (const [id,quantity,value] of [['milk-lot',14,14000],['cup-lot',30,600]]) {
      const balance = await s.StockBalance.get(id);
      assert.deepEqual([balance.quantity,balance.total_value], [quantity,value]);
    }
    assert.equal((await s.Account.get('raw-inventory')).balance, 14600);
    assert.equal((await s.Account.get('finished-inventory')).balance, 47800);
    assert.deepEqual(await s.JournalEntry.get(build.journal_id), originalJournal);
    assert.deepEqual(await s.JournalLine.filter({journal_id:build.journal_id},'id'), originalLines);
    assert.deepEqual(await s.StockMovement.filter({document_id:build.id},'id'), originalMovements);
    assert.deepEqual((await s.AuditLog.get(build.id)).assembly_build_result, originalRecord.assembly_build_result);
    const [journal] = await s.JournalEntry.filter({source_document_type:'AssemblyBuildCorrection'});
    assert.ok(journal?.id);
    assert.deepEqual((await s.JournalLine.filter({journal_id:journal.id})).map(line=>[line.account_id,line.debit,line.credit]).sort(),
      [['finished-inventory',0,4200],['raw-inventory',4200,0]]);
    const [audit] = await s.AuditLog.filter({action:'correct_assembly_build',entity_id:build.id});
    assert.equal(audit?.user_id, 'gm');
    assert.ok(JSON.stringify(audit).includes(correction.reason));
    const saleable = await invoke({action:'salesOrderStock',sourceType:'company',date:f.body.date});
    assert.equal(saleable.status, 200, JSON.stringify(saleable.data));
    assert.equal(saleable.data.products.find(product=>product.id==='nature').available, 90);
    const trace = await invoke({action:'batchTrace',productId:'nature',lotNumber:build.batch_number});
    assert.equal(trace.status,200,JSON.stringify(trace.data));
    assert.equal(trace.data.forward.produced,90);
  } finally {
    delete globalThis.__assemblyDatabase;
    await f.db.close();
  }
});

test('a multi-output correction uses the posted batch recipe and preserves downstream inventory history', async () => {
  const f = await fixture();
  const {s, invoke} = f;
  try {
    const nature = await s.Product.get('nature');
    await s.Product.create({...nature,id:'chocolate',sku:'CHOCOLATE',name:'Chocolate 500g'});
    const build = await postedBuildForCorrection(f, {
      rows:[{product_id:'nature',quantity:30},{product_id:'chocolate',quantity:20}],
      actualMaterials:[{product_id:'milk',quantity:25,unit:'kg'}]
    });
    // Previously posted builds saved the source warehouse and lot, before balance IDs were recorded.
    for (const row of build.orders) {
      await s.ProductionOrder.update(row.id,{assembly_build_inventory_account_id:null,assembly_build_overhead_account_id:null});
      for (const material of await s.ProductionMaterial.filter({production_order_id:row.id})) {
        const layers = material.assembly_build_source_lots.map(layer => {
          const legacyLayer = {...layer};
          delete legacyLayer.balance_id;
          return legacyLayer;
        });
        await s.ProductionMaterial.update(material.id,{assembly_build_source_lots:layers});
      }
    }
    const orderId = build.orders.find(order=>order.product_id==='chocolate').id;
    const open = {action:'assemblyCorrectionWorkspace',orderId};
    signInAsGM(f);
    const workspace = await invoke(open);
    assert.equal(workspace.status, 200, JSON.stringify(workspace.data));
    assert.deepEqual(workspace.data.rows.map(row=>row.product_id).sort(), ['chocolate','nature']);
    // A new master recipe applies to future builds, not this previously posted batch.
    await s.Product.update('nature',{components:nature.components.map(c=>c.product_id==='cups'?{...c,quantity:2}:c)});
    const body = {action:'correctAssemblyBuild',orderId,revision:workspace.data.revision,requestKey:crypto.randomUUID(),
      rows:[{product_id:'nature',quantity:20},{product_id:'chocolate',quantity:20}],
      actualMaterials:[{product_id:'milk',quantity:20,unit:'kg'}],reason:'Use the counted output and weighed milk for both flavours.',notes:'Counts checked'};
    const period = (await s.AccountingPeriod.list())[0];
    await s.AccountingPeriod.update(period.id,{status:'closed'});
    const before = await s.StockBalance.list('id');
    assert.notEqual((await invoke(body)).status, 200);
    assert.deepEqual(await s.StockBalance.list('id'),before);
    await s.AccountingPeriod.update(period.id,{status:'open'});
    const corrected = await invoke(body);
    assert.equal(corrected.status, 200, JSON.stringify(corrected.data));
    for (const row of build.orders) {
      const actual = await s.ProductionOrder.get(row.id);
      const [balance] = await s.StockBalance.filter({production_order_id:row.id});
      assert.deepEqual([actual.actual_output,actual.total_material_cost,balance.quantity,balance.total_value],[20,10400,20,10400]);
    }
    assert.equal((await s.StockBalance.get('cup-lot')).quantity,80);
    assert.equal((await s.StockBalance.get('milk-lot')).quantity,40);
    const latest = await invoke(open);
    assert.equal(latest.status, 200, JSON.stringify(latest.data));
    assert.equal(latest.data.actualMaterials[0].quantity,20);
    const [issuedLot] = await s.StockBalance.filter({production_order_id:orderId});
    await s.StockBalance.update(issuedLot.id,{quantity:19,total_value:9880});
    await s.StockMovement.create({product_id:'chocolate',movement_type:'customer_delivery',source_warehouse_id:'finished',
      lot_number:build.batch_number,production_order_id:orderId,document_type:'SalesOrder',document_id:'issued-sale',
      quantity:1,total_value:520,unit_cost:520,movement_date:f.body.date,status:'approved'});
    const stock = await s.StockBalance.list('id');
    const ledger = await s.JournalEntry.list('id');
    const changeCost = {...body,revision:latest.data.revision,requestKey:crypto.randomUUID(),actualMaterials:[{product_id:'milk',quantity:21,unit:'kg'}]};
    const refused = await invoke(changeCost);
    assert.notEqual(refused.status, 200, 'The caller cannot revalue a batch already used by sales.');
    const note = await invoke({...body,revision:latest.data.revision,requestKey:crypto.randomUUID(),notes:'Signed original is in the December binder.',reason:'Add the filing location.'});
    assert.equal(note.status, 200, JSON.stringify(note.data));
    assert.equal((await s.ProductionOrder.get(orderId)).notes,'Signed original is in the December binder.');
    assert.deepEqual(await s.StockBalance.list('id'),stock);
    assert.deepEqual(await s.JournalEntry.list('id'),ledger);
    // Keeping the unit cost unchanged must leave the cost of the already issued unit intact.
    const proportional = await invoke({...body,revision:note.data.revision,requestKey:crypto.randomUUID(),
      rows:[{product_id:'nature',quantity:18},{product_id:'chocolate',quantity:18}],
      actualMaterials:[{product_id:'milk',quantity:18,unit:'kg'}],reason:'Correct two sealed trays from the original count.'});
    assert.equal(proportional.status,200,JSON.stringify(proportional.data));
    const remaining = await s.StockBalance.get(issuedLot.id);
    assert.deepEqual([remaining.quantity,remaining.total_value],[17,8840]);
    assert.equal((await s.StockMovement.filter({document_id:'issued-sale'}))[0].total_value,520);
  } finally {
    delete globalThis.__assemblyDatabase;
    await f.db.close();
  }
});

test('an ingredient substitution with more finished cups and a lower carrying value replays exactly from stock movements', async () => {
  const f = await fixture();
  const {s, invoke} = f;
  try {
    const milk = await s.Product.get('milk'), nature = await s.Product.get('nature');
    await s.Product.create({...milk,id:'powder',sku:'POWDER',name:'Alternative milk powder',purchase_price:500});
    await s.StockBalance.create({id:'powder-lot',product_id:'powder',warehouse_id:'materials',quantity:50,total_value:25000,unit_cost:500,qc_status:'approved'});
    await s.Account.update('raw-inventory',{balance:87400});
    await s.Product.update('nature',{components:[...nature.components,{component_type:'inventory_part',product_id:'powder',quantity:500,unit:'g',unit_cost:0.5,cost_source:'registered'}]});
    const build = await postedBuildForCorrection(f);
    signInAsGM(f);
    const orderId = build.orders[0].id;
    const workspace = await invoke({action:'assemblyCorrectionWorkspace',orderId});
    assert.equal(workspace.status,200,JSON.stringify(workspace.data));
    const corrected = await invoke({action:'correctAssemblyBuild',orderId,revision:workspace.data.revision,requestKey:crypto.randomUUID(),
      rows:[{product_id:'nature',quantity:105}],actualMaterials:[{product_id:'powder',quantity:40,unit:'kg'}],
      reason:'The paper sheet lists 40 kg of the alternative powder and 105 sealed cups.',notes:''});
    assert.equal(corrected.status,200,JSON.stringify(corrected.data));
    const [balance] = await s.StockBalance.filter({production_order_id:orderId});
    assert.deepEqual([balance.quantity,balance.total_value],[105,22100]);
    assert.equal((await s.StockBalance.get('milk-lot')).quantity,60);
    assert.equal((await s.StockBalance.get('powder-lot')).quantity,10);
    assert.equal((await s.StockBalance.get('cup-lot')).quantity,15);
    assert.equal((await s.Account.get('finished-inventory')).balance,22100);
    assert.equal((await s.Account.get('raw-inventory')).balance,65300);
    const movements = await s.StockMovement.filter({product_id:'nature',lot_number:build.batch_number});
    const net = field => movements.reduce((total,row) => total + (row.destination_warehouse_id==='finished'?1:-1)*Number(row[field]),0);
    assert.equal(net('quantity'),105);
    assert.equal(net('total_value'),22100);
    const latest = await invoke({action:'assemblyCorrectionWorkspace',orderId});
    assert.deepEqual(latest.data.actualMaterials.map(row=>[row.product_id,row.quantity]),[['powder',40]]);
  } finally {
    delete globalThis.__assemblyDatabase;
    await f.db.close();
  }
});

test('audited inventory and accounting reconcile across purchasing, physical counts, production, sales and returns', async () => {
  const f = await fixture('production_manager', { openingStock: false });
  const { s, state, body: { date } } = f;
  const production = state.context;
  const gm = { id: 'gm', role: 'admin', full_name: 'General Manager' };
  const admin = { ...production, user: gm, employee: null, role: 'admin' };
  state.context = admin;
  const app = await runtime();
  const invoke = async body => {
    const result = await f.invoke(body);
    assert.equal(result.status, 200, body.action + ': ' + JSON.stringify(result.data));
    return result.data;
  };
  const snapshot = async () => {
    const response = await app.inventoryOverview(new Request('http://localhost/api/inventory/overview'));
    assert.equal(response.status, 200);
    return response.json();
  };
  const accounts = [
    ['payable', '4010', 'liability', 'credit'], ['receivable', '4110', 'asset', 'debit'],
    ['revenue', '7010', 'revenue', 'credit'], ['tax', '4430', 'liability', 'credit'],
    ['cogs', '6010', 'cogs', 'debit'], ['over-short', '6500', 'expense', 'debit'],
    ['tasting', '6510', 'expense', 'debit'], ['replacement', '6520', 'expense', 'debit'],
    ['inventory-assets', '1300', 'asset', 'debit'], ['recovered-packaging', '1330', 'asset', 'debit'],
  ];
  try {
    await s.Account.bulkCreate(accounts.map(([id, account_number, account_type, normal_balance]) => ({
      id, account_number, name: id, account_type, normal_balance, balance: 0, is_active: true, is_posting: true,
    })));
    await s.Account.update('inventory-assets', { name: 'Inventory Assets', is_posting: false });
    await s.Account.update('recovered-packaging', { name: 'Recovered Packaging', parent_id: 'inventory-assets' });
    const rules = [
      ['supplier_payable', 'payable'], ['customer_receivable', 'receivable'], ['sales_revenue', 'revenue'],
      ['tax_payable', 'tax'], ['direct_material_cogs', 'cogs'], ['finished_goods_inventory', 'finished-inventory'],
      ['raw_material_inventory', 'raw-inventory'], ['packaging_inventory', 'raw-inventory'],
      ['recovered_packaging_inventory', 'recovered-packaging'],
      ['stock_count_offset_expense', 'over-short'], ['marketing_degustation_expense', 'tasting'],
      ['customer_replacement_expense', 'replacement'],
    ];
    await s.PostingRule.bulkCreate(rules.map(([rule_key, account_id]) => ({ rule_key, account_id, is_active: true })));
    await s.Warehouse.bulkCreate([
      { id: 'packaging', name: 'Packaging', code: 'PACK', warehouse_type: 'packaging', is_active: true },
      { id: 'quarantine', name: 'Quarantine', code: 'QC', warehouse_type: 'quarantine', is_active: true },
      { id: 'pool', name: 'Company pool', code: 'POOL', warehouse_type: 'general', is_active: true, central_inventory_pool: true },
    ]);
    const policy = { policy: 'central-company-stock-v1', enabled: true, effective_date: date, activation_id: 'CIA-' + 'a'.repeat(64), central_warehouse_id: 'pool' };
    await s.CompanySettings.update('settings', { centralized_inventory: policy, next_invoice_number: 1, next_po_number: 1 });
    await s.AuditLog.create({
      id: policy.activation_id, user_id: gm.id, action: 'activate_central_inventory', module: 'inventory',
      entity_type: 'CompanySettings', entity_id: 'settings', audit_source: 'server_verified',
      centralized_inventory_policy: policy.policy, centralized_inventory_activation: policy, description: 'Verified fixture activation',
    });
    await s.Customer.create({ id: 'customer', business_name: 'Customer without a branch', is_active: true, balance: 0 });
    await s.Supplier.create({ id: 'vendor', name: 'Materials vendor', is_active: true, balance: 0 });
    const createInventoryItem = async input => app.entityOperation(admin, 'Product', 'create', [{
      inventory_account_id: 'raw-inventory', cogs_account_id: 'cogs', is_active: true, ...input,
    }]);
    const milk = await createInventoryItem({ sku: 'MILK-NEW', name: 'Yogurt milk', category: 'Ingredients', inventory_type: 'raw_material', unit_of_measure: 'kg', purchase_price: 1000 });
    const cups = await createInventoryItem({ sku: 'CUPS-NEW', name: 'Yogurt cups', category: 'Packaging', inventory_type: 'packaging', unit_of_measure: 'ea', purchase_price: 20 });
    await s.Supplier.update('vendor', { supplier_items: [
      { product_id: milk.id, unit: 'kg', unit_price: 1000 },
      { product_id: cups.id, unit: 'ea', unit_price: 20 },
    ] });
    const catalogue = await invoke({ action: 'purchasesWorkspace', catalogue: true, supplierId: 'vendor' });
    const initial = await snapshot();
    for (const item of [milk, cups]) {
      const exact = row => [row.id, row.name, row.category, row.unit_of_measure];
      assert.deepEqual(exact(catalogue.products.find(row => row.id === item.id)), exact(initial.products.find(row => row.id === item.id)));
    }
    assert.equal(catalogue.products.some(row => row.id === 'nature'), false);

    const receiver={id:'accountant-login',role:'user',full_name:'Receiving accountant'};
    const receivingEmployee=await s.Employee.create({id:'accountant',user_id:receiver.id,role:'warehouse_manager',job_title:'Accountant',full_name:receiver.full_name,status:'active'});
    const accountant={...production,user:receiver,employee:decorateEmployee(receiver,receivingEmployee,production.roleCatalogue),role:'warehouse_manager'};
    const purchase = async (item, warehouseId, quantity, unit_price, ordered=quantity) => {
      const { order } = await invoke({
        action: 'saveSupplierOrder', requestKey: crypto.randomUUID(), status: 'confirmed',
        order: { supplier_id: 'vendor', warehouse_id: warehouseId, order_date: date, payment_terms: 'credit',
          lines: [{ product_id: item.id, quantity:ordered, unit_price, tax_rate: 0 }] },
      });
      const [line] = await s.PurchaseOrderLine.filter({ po_id: order.id });
      assert.equal(line.product_id, item.id);
      state.context=accountant;
      assert.ok((await invoke({action:'purchasesWorkspace',section:'receiving'})).orders.some(po=>po.id===order.id));
      const receive = { action: 'receiveSupplierOrder', requestKey: crypto.randomUUID(), orderId: order.id, date, warehouseId,
        lines: [{ po_line_id: line.id, quantity, expected_remaining:ordered, lot_number: item.sku + '-LOT' }] };
      if(quantity!==ordered){
        assert.match((await f.invoke(receive)).data.error,/Explain the difference/);
        receive.memo='Two bags remained with the supplier.';
      }
      const { receipt } = await invoke(receive);
      const [bill]=await s.Bill.filter({po_id:order.id});
      assert.equal(bill.balance, quantity * unit_price);
      assert.equal((await invoke(receive)).reused, true);
      const details=await invoke({action:'purchasesWorkspace',orderId:order.id});
      assert.deepEqual([details.orderLines[0].quantity,details.orderLines[0].received_quantity],[ordered,quantity]);
      assert.equal(details.receipts[0].receipt_memo,receive.memo||'');
      state.context=admin;
      assert.equal((await s.GoodsReceiptLine.filter({ receipt_id: receipt.id }))[0].product_id, item.id);
    };
    await purchase(milk, 'materials', 58, 1000, 60);
    await purchase(cups, 'packaging', 103, 20);
    const count = async (item, warehouseId, quantity, variance, value) => {
      const ws = await invoke({ action: 'warehouseAdjustmentWorkspace', productId: item.id, warehouseId });
      const [row] = ws.rows;
      const view = await snapshot();
      const shown = stockOnHandGroups(view.products, view.balances, view.warehouses, { warehouseId }).find(group => group.product.id === item.id);
      assert.equal(shown.quantity, row.book_quantity);
      assert.equal(ws.items.find(product => product.id === item.id).on_hand_all_locations, shown.quantity);
      const { journal_id } = await invoke({
        action: 'postWarehouseAdjustment', requestKey: crypto.randomUUID(), date, warehouseId, purpose: 'operating',
        lossAccountId: 'over-short', gainAccountId: 'over-short', reference: 'COUNT-' + item.sku,
        reason: 'Verified quantity on signed count sheet',
        rows: [{ balance_id: row.balance_id, fingerprint: row.fingerprint, counted_quantity: quantity }],
      });
      const journalLines = await s.JournalLine.filter({ journal_id });
      const inventory = journalLines.find(line => line.account_id === 'raw-inventory');
      const offset = journalLines.find(line => line.account_id === 'over-short');
      assert.deepEqual([inventory.debit, inventory.credit, offset.debit, offset.credit], value > 0 ? [value, 0, 0, value] : [0, -value, -value, 0]);
      const [movement] = await s.StockMovement.filter({ journal_id });
      assert.equal(movement.quantity, Math.abs(variance));
    };
    await count(milk, 'materials', 60, 2, 2000);
    await count(cups, 'packaging', 102, -1, -20);

    const components = [
      { component_type: 'inventory_part', product_id: milk.id, quantity: 500, unit: 'g', unit_cost: 1, cost_source: 'registered' },
      { component_type: 'inventory_part', product_id: cups.id, quantity: 1, unit: 'ea', unit_cost: 20, cost_source: 'registered', recover_on_exchange: true },
    ];
    await s.Product.update('nature', { components });
    const large = await s.Product.get('nature');
    await s.Product.create({ ...large, id: 'small', sku: 'NATURE-250', name: 'Nature 250g', components: [{ ...components[0], quantity: 250 }, components[1]] });
    const build = async (batchNumber, rows) => {
      state.context = production;
      const request = { date, batchNumber, warehouseId: 'finished', rows, actualMaterials: [{ product_id: milk.id, quantity: rows.reduce((quantity, row) => quantity + row.quantity * (row.product_id === 'small' ? 0.25 : 0.5), 0), unit: 'kg' }] };
      const preview = await invoke({ ...request, action: 'previewAssemblyBuild' });
      const saved = await invoke({ ...request, action: 'postAssemblyBuild', requestKey: crypto.randomUUID(), fingerprint: preview.fingerprint });
      state.context = admin;
      return saved;
    };
    const manufactured = await build('Build-100', [{ product_id: 'nature', quantity: 100 }, { product_id: 'small', quantity: 2 }]);
    assert.equal(manufactured.total_cost, 52540);
    const [madeLot] = await s.StockBalance.filter({product_id:'nature'});
    assert.equal((await s.StockBalance.filter({product_id:cups.id}))[0].quantity, 0);
    const stock = () => invoke({ action: 'salesOrderStock', sourceType: 'company', date });
    assert.equal((await stock()).products.find(row => row.id === 'nature').available, 100);
    const order = {
      action: 'recordSuppliedOrder', requestKey: crypto.randomUUID(), sourceType: 'company', customerId: 'customer', date,
      receiptReference: 'SALE-01', paymentType: 'credit', expectedTotal: 2000,
      lines: [{ product_id: 'nature', quantity: 2, unit_price: 1000, discount_pct: 0 }],
    };
    const sale = await invoke(order);
    assert.equal((await invoke(order)).reused, true);
    assert.equal((await s.InvoiceLine.filter({ invoice_id: sale.invoiceId }))[0].cogs_total, 1040);
    const tasting = await invoke({
      action: 'recordCentralDegustation', source: 'company', requestKey: crypto.randomUUID(), date, reason: 'Customer tasting',
      lines: [{ product_id: 'nature', quantity: 1 }],
    });
    assert.equal(tasting.record.cost, 520);
    assert.equal((await s.Account.get('tasting')).balance, 520);
    assert.equal((await stock()).products.find(row => row.id === 'nature').available, 97);

    const exchange = {
      action: 'recordSuppliedOrder', requestKey: crypto.randomUUID(), sourceType: 'company', customerId: 'customer',
      originalInvoiceId: sale.invoiceId, date, paymentType: 'exchange', expectedTotal: 0, lines: [], replacementsDeclared: true,
      stockReplacements: [{ product_id: 'nature', quantity: 1, reason: 'damaged', lot_number: madeLot.lot_number,
        replacement_product_id: 'small', replacement_quantity: 1,
        recovered_packaging: [{ product_id: cups.id, quantity: 1, disposition: 'reuse_review' }] }],
    };
    await s.Warehouse.create({ id: 'other-cold-room', name: 'Other Cold Room', code: 'FG2', warehouse_type: 'cold_room', is_active: true });
    const missingLocation = await f.invoke(exchange);
    assert.equal(missingLocation.status, 400);
    assert.match(missingLocation.data.error, /central finished goods location is not configured/);
    assert.equal((await s.SpoilageRecord.list()).length, 0);
    await s.Warehouse.update('other-cold-room', { is_active: false });
    const result = await invoke(exchange);
    assert.equal(result.invoiceId, '');
    const journalCount = (await s.JournalEntry.list()).length;
    const movementCount = (await s.StockMovement.list()).length;
    assert.equal((await invoke(exchange)).reused, true);
    assert.equal((await s.StockMovement.list()).length, movementCount);
    assert.equal((await s.JournalEntry.list()).length, journalCount);
    const [returnRecord] = await s.SpoilageRecord.list();
    assert.ok(!returnRecord.location_id);
    assert.equal(returnRecord.exchange_packaging_original_invoice_id, sale.invoiceId);
    assert.equal(returnRecord.replacement_cost, 270);
    assert.equal(returnRecord.exchange_packaging_result.production_order_id, madeLot.production_order_id);
    assert.equal((await stock()).products.find(row => row.id === 'small').available, 1);
    assert.equal((await stock()).products.find(row => row.id === 'nature').available, 97);
    const exchangeView = await snapshot();
    const exchangeStock = stockOnHandGroups(exchangeView.products, exchangeView.balances, exchangeView.warehouses);
    assert.equal(exchangeStock.find(group => group.product.id === 'nature').available, 97);
    assert.equal(exchangeStock.find(group => group.product.id === 'small').quantity, 1);
    const recovered = (await s.StockBalance.filter({ product_id: cups.id })).find(row => row.inventory_recovery_id);
    assert.equal(recovered.quantity, 1);
    assert.notEqual(recovered.qc_status, 'approved');
    const recoveryRequest = async body => {
      const response = await app.recover(new Request('http://localhost/api/inventory/recovery', { method: 'POST', body: JSON.stringify(body) }));
      return { status: response.status, data: await response.json() };
    };
    const recover = async body => {
      const result = await recoveryRequest(body);
      assert.equal(result.status, 200, body.action + ': ' + JSON.stringify(result.data));
      return result.data;
    };
    const valuePackaging = { action: 'value_exchange_packaging', balanceId: recovered.id, value: 20, reference: 'Verified recovery estimate', inspectionConfirmed: true };
    const overvalued = await recoveryRequest({ ...valuePackaging, value: 21 });
    assert.equal(overvalued.status, 400);
    assert.match(overvalued.data.error, /exceeds the supported packaging cost/);
    await recover(valuePackaging);
    assert.equal((await recover(valuePackaging)).reused, true);
    assert.equal((await s.Account.get('recovered-packaging')).balance, 20);
    assert.equal((await s.StockBalance.get(recovered.id)).inventory_recovery_account_id, 'recovered-packaging');
    assert.equal((await s.Account.get('replacement')).balance, 250);
    const release = { action: 'release', balanceId: recovered.id, reference: 'QC approved food-contact reuse', inspectionConfirmed: true, warehouseId: 'packaging' };
    const awaitingApproval = await recoveryRequest(release);
    assert.equal(awaitingApproval.status, 400);
    assert.match(awaitingApproval.data.error, /food-contact reuse approval/);
    assert.equal((await s.StockBalance.get(recovered.id)).qc_status, 'quarantine');
    await recover({ ...release, reuseApproved: true });
    const rerun = await build('Build-101', [{ product_id: 'nature', quantity: 1 }]);
    assert.equal(rerun.total_cost, 520);
    assert.equal((await s.Account.get('recovered-packaging')).balance, 0);
    assert.ok((await s.StockBalance.filter({ product_id: cups.id })).every(row => row.quantity === 0 && row.total_value === 0));
    assert.equal((await stock()).products.find(row => row.id === 'nature').available, 98);

    const noRecovery = {
      ...exchange, requestKey: crypto.randomUUID(), originalInvoiceId: undefined,
      stockReplacements: [{ product_id: 'nature', quantity: 1, reason: 'expired', expiry_date: '2020-01-01',
        replacement_product_id: 'nature', replacement_quantity: 1, recovered_packaging: [] }],
    };
    await invoke(noRecovery);
    assert.equal((await s.Account.get('replacement')).balance, 770);
    assert.equal((await stock()).products.find(row => row.id === 'nature').available, 97);
    assert.ok((await s.StockBalance.filter({ product_id: cups.id })).every(row => row.quantity === 0));

    const expiredExchange = {
      ...exchange, requestKey: crypto.randomUUID(), receiptReference: 'EXPIRED-01', originalInvoiceId: undefined,
      stockReplacements: [{ product_id: 'nature', quantity: 2, reason: 'expired' }],
    };
    const affected = ['StockBalance', 'StockMovement', 'JournalEntry', 'JournalLine', 'SalesOrder', 'SpoilageRecord', 'Account', 'CompanySettings', 'AuditLog'];
    const dbState = async () => Object.fromEntries(await Promise.all(affected.map(async table => [table, await s[table].list('id')])));
    const beforeFailure = await dbState();
    state.checkQuery = (sql, params) => {
      if (sql.startsWith('INSERT INTO public."audit_log"') && params.includes('record_supplied_order')) throw Error('Exchange audit unavailable');
    };
    const failed = await f.invoke(expiredExchange);
    state.checkQuery = null;
    assert.equal(failed.status, 400);
    assert.match(failed.data.error, /Exchange audit unavailable/);
    assert.deepEqual(await dbState(), beforeFailure);
    const savedExpiredExchange = await invoke(expiredExchange);
    assert.equal(savedExpiredExchange.invoiceId, '');
    const afterExpiredExchange = await dbState();
    assert.equal((await invoke(expiredExchange)).reused, true);
    assert.deepEqual(await dbState(), afterExpiredExchange);

    const [expiredReturn] = await s.SpoilageRecord.filter({ receipt_reference: 'EXPIRED-01' });
    assert.equal(expiredReturn.status, 'replaced');
    assert.ok(!expiredReturn.returned_expiry_date);
    assert.ok(!expiredReturn.exchange_packaging_original_invoice_id);
    assert.equal(expiredReturn.replacement_cost, 1040);
    assert.equal(expiredReturn.exchange_packaging_result.recovered_value, 40);
    assert.equal(afterExpiredExchange.JournalEntry.length, beforeFailure.JournalEntry.length + 1);
    const expiredJournalLines = await s.JournalLine.filter({ journal_id: expiredReturn.journal_id });
    assert.deepEqual(expiredJournalLines.map(line => [line.account_id, line.debit, line.credit]).sort(), [
      ['finished-inventory', 0, 1040], ['recovered-packaging', 40, 0], ['replacement', 1000, 0],
    ]);
    const expiredMovements = await s.StockMovement.filter({ journal_id: expiredReturn.journal_id });
    const issuedYogurt = expiredMovements.filter(row => row.product_id === 'nature');
    const [recoveredCup] = expiredMovements.filter(row => row.product_id === cups.id);
    assert.equal(expiredMovements.length, issuedYogurt.length + 1);
    assert.ok(issuedYogurt.every(row => row.source_warehouse_id === 'finished'));
    assert.equal(issuedYogurt.reduce((quantity, row) => quantity + row.quantity, 0), 2);
    assert.equal(issuedYogurt.reduce((value, row) => value + row.total_value, 0), 1040);
    assert.deepEqual([recoveredCup.quantity, recoveredCup.total_value, recoveredCup.destination_warehouse_id], [2, 40, 'quarantine']);
    assert.equal((await s.Account.get('replacement')).balance, 1770);
    assert.equal((await s.Account.get('finished-inventory')).balance, 49670);
    assert.equal((await s.Account.get('recovered-packaging')).balance, 40);
    assert.equal((await stock()).products.find(row => row.id === 'nature').available, 95);

    const [autoCup] = (await s.StockBalance.filter({ product_id: cups.id })).filter(row => row.quantity > 0);
    assert.deepEqual([autoCup.quantity, autoCup.total_value, autoCup.qc_status], [2, 40, 'quarantine']);
    assert.ok(autoCup.inventory_recovery_valued_at);
    assert.equal(autoCup.inventory_recovery_account_id, 'recovered-packaging');
    const revalued = await recoveryRequest({ ...valuePackaging, balanceId: autoCup.id, value: 40 });
    assert.equal(revalued.status, 400);
    assert.match(revalued.data.error, /already has a valuation/);
    const autoRelease = { ...release, balanceId: autoCup.id };
    assert.equal((await recoveryRequest(autoRelease)).status, 400);
    state.context = production;
    const heldPreview = await invoke({ ...f.body, actualMaterials: [{ product_id: milk.id, quantity: 1, unit: 'kg' }], action: 'previewAssemblyBuild', rows: [{ product_id: 'nature', quantity: 2 }] });
    state.context = admin;
    assert.equal(heldPreview.can_build, false);
    const heldCups = heldPreview.materials.find(row => row.product_id === cups.id);
    assert.deepEqual([heldCups.on_hand, heldCups.available, heldCups.missing], [2, 0, 2]);
    await recover({ ...autoRelease, reuseApproved: true });
    assert.equal((await build('Build-102', [{ product_id: 'nature', quantity: 2 }])).total_cost, 1040);
    const consumedCup = await s.StockBalance.get(autoCup.id);
    assert.deepEqual([consumedCup.quantity, consumedCup.total_value], [0, 0]);
    assert.equal((await s.Account.get('recovered-packaging')).balance, 0);
    assert.equal((await stock()).products.find(row => row.id === 'nature').available, 97);
    assert.equal((await s.Invoice.list()).length, 1);
    assert.equal((await s.Customer.get('customer')).balance, 2000);
    assert.equal((await s.Account.get('cogs')).balance, 1040);
    assert.equal((await s.Account.get('finished-inventory')).balance, 50710);

    const statements = await invoke({action: 'businessOverview', from: date, to: date});
    assert.deepEqual({
      sales: statements.sales, cogs: statements.cogs, otherIncome: statements.other_income,
      profit: statements.profit, inventory: statements.inventory.amount,
    }, {sales: 1677.15, cogs: 1040, otherIncome: 0, profit: 327.15, inventory: 58710});
    const position = await invoke({action: 'accountPosition', date});
    const centsFor = accountType => position.accounts.filter(account => account.account_type === accountType).reduce((total, account) => {
      const entry = position.balances[account.id];
      return total + Math.round((entry?.debit || 0) * 100) - Math.round((entry?.credit || 0) * 100);
    }, 0);
    assert.equal(centsFor('asset') + centsFor('liability'), Math.round(statements.profit * 100));
    const integrity = await app.integrity();
    const report = await integrity.json();
    assert.equal(integrity.status, 200, JSON.stringify(report));
    assert.equal(report.totals.difference, 0);
    assert.equal(report.inventory_reconciliation.lot_difference_count, 0, JSON.stringify(report.inventory_reconciliation.lots));
    assert.equal(report.inventory_reconciliation.reference_issue_count, 0, JSON.stringify(report.inventory_reconciliation.references));
    assert.ok(report.inventory_reconciliation.accounts.every(row => row.value_difference === 0), JSON.stringify(report.inventory_reconciliation.accounts));
  } finally {
    delete globalThis.__assemblyDatabase;
    await f.db.close();
  }
});
