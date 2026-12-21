import test from 'node:test';
import assert from 'node:assert/strict';
import {directoryIndex,matchingCustomers} from '../src/lib/customer-directory.js';
import {assertEntityAccess} from '../src/server/access.js';
import {FEATURE_AUTHORITY} from '../src/server/domain/roles.js';
import {featureContext} from '../src/server/feature-access.js';
import {customerDirectoryIndex} from '../src/server/domain/customer-directory-index.js';

const accounts=[
  {id:'hq',business_name:'MAHIMA'},
  {id:'east',business_name:'Jouvence',parent_id:'hq',acquired_by_id:'agent'},
  {id:'west',business_name:'Coron',parent_id:'hq',registered_employee_id:'clerk',acquisition_source:'management_entry'},
];
const points=[
  {id:'jouvence',customer_id:'east',name:'Boutique A',address:'Rue du Château',assigned_hotesse_ids:['h1'],delivery_zone_id:'A'},
  {id:'coron',customer_id:'west',name:'Boutique B',assigned_hotesse_ids:['h2']},
];
const employees=[{id:'h1',full_name:'Alice'},{id:'h2',full_name:'Marie'},{id:'agent',full_name:'Prospector'}];
test('directory filters combine branch, accent-insensitive address, zone, current assignment and actual acquirer',()=>{
  const index=directoryIndex(accounts,points,employees,[{id:'A',name:'South'}]);
  assert.deepEqual(matchingCustomers(index,{search:'mahima chateau',zone:'A',host:'h1',agent:'agent'}).map(row=>row.id),['east']);
  assert.deepEqual(matchingCustomers(index,{search:'mahi coron',host:'h2',agent:'unassigned'}).map(row=>row.id),['west']);
  assert.deepEqual(matchingCustomers(index,{search:'jouvence',host:'h2'}),[]);
  assert.deepEqual(index.agents,[{id:'agent',name:'Prospector'}]);
});
test('the hôtesse directory returns her assigned point and its parent name without sibling or salary records',async()=>{
  const fixtures={Customer:accounts,CustomerLocation:points,Employee:employees};
  const eq=(actual,filter)=>filter?.$in?filter.$in.some(v=>Array.isArray(actual)?actual.includes(v):v===actual):filter?.$ne!==undefined?actual!==filter.$ne:actual===filter;
  const entities=Object.fromEntries(Object.entries(fixtures).map(([key,rows])=>[key,{filter:async where=>rows.filter(row=>Object.entries(where).every(([k,v])=>eq(row[k],v)))}]));
  const client={auth:{assertModule:key=>assert.equal(key,'customers'),staff:async()=>({id:'h1',user_id:'user',role:'hotesse',status:'active'})},asServiceRole:{entities}};
  const context={user:{id:'user',role:'user'},employee:await client.auth.staff(),role:'hotesse'};
  assert.equal(featureContext(context,'customers','admin'),context);
  const elevated={...context,role:'admin',user:{...context.user,[FEATURE_AUTHORITY]:{role:'admin',module:'customers'}}};
  for(const entity of ['Customer','CustomerLocation'])assert.throws(()=>assertEntityAccess(elevated,entity,'filter'),/assigned points/);
  const result=await customerDirectoryIndex(client,{id:'user',role:'user'});
  assert.deepEqual(result.points.map(p=>[p.customer.id,p.id,p.parent_name]),[['east','jouvence','MAHIMA']]);
  assert.doesNotMatch(JSON.stringify(result),/Coron|\bh2\b|salary|acquired_by/);
  await assert.rejects(customerDirectoryIndex(client,{id:'other',role:'user'}),/active staff/i);
});
