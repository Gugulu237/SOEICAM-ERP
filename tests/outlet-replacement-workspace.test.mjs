import test from 'node:test';
import assert from 'node:assert/strict';
import {date,fixture,user} from './helpers/cashier.mjs';
import {requireOutletReplacementAccess,requireOutletReplacementDelivery} from '../src/server/domain/outlet-replacement-access.js';
import {outletReplacementWorkspace,replacementSupplyPoints} from '../src/server/domain/outlet-replacement-workspace.js';
import {isReadOnlyFunction} from '../src/lib/function-actions.js';

test('the supply picker maps the customer, child branches, reporting locations and historical main-address receipts',async()=>{
  const {entities:s,rows}=await fixture();
  const resolve=(id,location='')=>replacementSupplyPoints(s,id,location);
  assert.deepEqual(await resolve('customer-a'),{pointKey:'customer:customer-a',pointKeys:['customer:customer-a']});
  rows.Customer.push({id:'child',parent_id:'customer-a',business_name:'Child',is_active:true});
  rows.CustomerLocation.push(
    {id:'east',customer_id:'customer-a',name:'East',is_active:true},
    {id:'main',customer_id:'customer-a',field_main_address:true,is_active:true},
    {id:'report',customer_id:'customer-a',customer_reporting_point:true,is_active:true},
    {id:'child-main',customer_id:'child',field_main_address:true,is_active:true});
  assert.deepEqual((await resolve('customer-a','east')).pointKeys,['location:east']);
  assert.deepEqual((await resolve('customer-a','child')).pointKeys,['customer:child','location:child-main']);
  for(const id of ['main','report'])assert.deepEqual((await resolve('customer-a',id)).pointKeys,['customer:customer-a','location:main']);
  await assert.rejects(resolve('customer-a'),{status:400});
  assert.deepEqual((await replacementSupplyPoints(s,'customer-a','',true)).pointKeys,['customer:customer-a','location:main']);
  await assert.rejects(resolve('customer-a','child-main'),{status:400});
  await assert.rejects(resolve('child','east'),{status:400});
});

test('quantity workspace keeps operational delivery, accountant review and supply planning permissions distinct',async()=>{
  const {client,rows}=await fixture();
  const staff=rows.Employee[0];
  client.auth.staff=async()=>staff;
  const read=()=>outletReplacementWorkspace(client,user,{action:'outletReplacementWorkspace'});
  const policy={policy:'central-company-stock-v1',enabled:true,activation_id:'CIA-'+'1'.repeat(64),effective_date:date,central_warehouse_id:'central'};
  rows.CompanySettings[0].centralized_inventory=policy;
  rows.AuditLog.push({id:policy.activation_id,action:'activate_central_inventory',module:'inventory',entity_type:'CompanySettings',
    entity_id:rows.CompanySettings[0].id,audit_source:'server_verified',user_id:'gm',centralized_inventory_activation:policy,centralized_inventory_policy:policy.policy});
  rows.Warehouse.push({id:'central',warehouse_type:'general',central_inventory_pool:true,is_active:true});
  Object.assign(staff,{role:'commercial',assigned_role:'commercial',allowed_modules:['commercial']});
  assert.deepEqual(await read(),{rows:[],pointKey:'',allPoints:true,canDeliver:true,canReview:false});
  assert.equal((await requireOutletReplacementDelivery(client,user,'customer:customer-a')).point.customer_id,'customer-a');
  Object.assign(staff,{role:'warehouse_manager',assigned_role:'supply_chain_manager',allowed_modules:['sales_reports']});
  assert.deepEqual(await read(),{rows:[],pointKey:'',allPoints:true,canDeliver:false,canReview:false});
  await assert.rejects(requireOutletReplacementDelivery(client,user,'customer:customer-a'),{status:403});
  Object.assign(staff,{assigned_role:'warehouse_manager',allowed_modules:['accounting']});
  assert.equal((await read()).canReview,true);
  Object.assign(staff,{role:'driver',allowed_modules:['commercial','sales','accounting']});
  await assert.rejects(read());
  Object.assign(staff,{role:'commercial',user_id:'another-login'});
  await assert.rejects(read(),{status:403});
  Object.assign(staff,{role:'commercial',user_id:user.id,allowed_modules:['commercial']});
  rows.CompanySettings[0].centralized_inventory={enabled:false};
  await assert.rejects(requireOutletReplacementAccess(client,user),{status:403});
  assert.equal(isReadOnlyFunction('fieldOps','outletReplacementWorkspace'),true);
  for(const action of ['reviewOutletReplacement','recordOutletReplacementDelivery'])assert.equal(isReadOnlyFunction('fieldOps',action),false);
});
