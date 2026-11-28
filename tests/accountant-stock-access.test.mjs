import test from 'node:test';
import assert from 'node:assert/strict';
import {canRecordAccountantStock} from '../src/lib/accountant-stock-access.js';
import {requireAccountantStock} from '../src/server/domain/accountant-stock-access.js';
import {isReadOnlyFunction} from '../src/lib/function-actions.js';
import {FEATURE_AUTHORITY} from '../src/server/domain/roles.js';

const user={id:'bookkeeper',role:'user'};
const accountant={id:'employee-a',user_id:user.id,role:'warehouse_manager',assigned_role:'accountant',access_template:'warehouse_manager',status:'active',allowed_modules:['accounting']};
function context(staff,modules=['accounting']){
  const checked=[];
  return {checked,entities:{Employee:{filter:async()=>[]}},auth:{staff:async()=>staff,assertModule:name=>{
    checked.push(name);if(!modules.includes(name))throw Object.assign(Error('Module disabled'),{status:403});
  }}};
}

test('accountant navigation requires the assigned role, an active employee and access to Accounting',()=>{
  assert.equal(canRecordAccountantStock('warehouse_manager',accountant,['accounting']),true);
  assert.equal(canRecordAccountantStock('warehouse_manager',{...accountant,assigned_role:'comptable'},['accounting']),true);
  for(const overrides of [{assigned_role:'supply_chain_manager'},{assigned_role:'commercial'},{status:'inactive'},{employee_removed_at:'2026-01-01'}]){
    assert.equal(canRecordAccountantStock('warehouse_manager',{...accountant,...overrides},['accounting']),false);
  }
  assert.equal(canRecordAccountantStock('warehouse_manager',null,['accounting']),false);
  assert.equal(canRecordAccountantStock('warehouse_manager',accountant,['inventory']),false);
  assert.equal(canRecordAccountantStock('admin',null,['accounting']),true);
  assert.equal(canRecordAccountantStock('admin',null,[]),false);
});

test('accountant stock authorization uses the authenticated user, linked active employee and real module grant',async()=>{
  const client=context(accountant);
  assert.deepEqual(await requireAccountantStock(client,user),{employee:accountant,role:'warehouse_manager'});
  assert.deepEqual(client.checked,['accounting']);
  const gm={id:'gm',role:'admin'};
  assert.deepEqual(await requireAccountantStock(context(null),gm),{employee:null,role:'admin'});
  await assert.rejects(requireAccountantStock(context(null,['sales']),gm),/Module disabled/);
  for(const staff of [null,{...accountant,user_id:'other'},{...accountant,status:'suspended'},
    {...accountant,employee_removed_at:'2026-11-16'},{...accountant,allowed_modules:['inventory']},
    {...accountant,assigned_role:'supply_chain_manager'},{...accountant,access_template:'admin'},
    {...accountant,role:'cashier',access_template:'cashier',assigned_role:'cashier'}]){
    await assert.rejects(requireAccountantStock(context(staff),user));
  }
  await assert.rejects(requireAccountantStock(context(accountant,[]),user),/Module disabled/);
  await assert.rejects(requireAccountantStock(context(null),{...user,[FEATURE_AUTHORITY]:{role:'admin',module:'accounting'}}));
});

test('stock entry workspaces and the register are reads; both posting actions require a transaction',()=>{
  for(const action of ['centralDegustationWorkspace','outletExpiryWorkspace','accountantStockRegister'])assert.equal(isReadOnlyFunction('fieldOps',action),true,action);
  for(const action of ['recordCentralDegustation','recordOutletExpiryReceipt'])assert.equal(isReadOnlyFunction('fieldOps',action),false,action);
});
