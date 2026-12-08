import test from 'node:test';
import assert from 'node:assert/strict';
import {assemblyBatchHistory} from '../src/server/domain/assembly-history.js';

function store(rows) {
  return {
    get:async id=>rows.find(row=>row.id===id),
    filter:async(query,sort,limit,skip=0)=>rows.filter(row=>Object.entries(query).every(([key,value])=>{
      if(value===null)return row[key]==null;
      if(typeof value!=='object')return row[key]===value;
      if(value.$in)return value.$in.includes(row[key]);
      return (!value.$gte || row[key]>=value.$gte)&&(!value.$lte || row[key]<=value.$lte);
    })).sort((a,b)=>{
      const field=sort.replace(/^-/,'');
      if(a[field]==null)return b[field]==null?0:1;
      if(b[field]==null)return -1;
      return String(a[field]).localeCompare(String(b[field]))*(sort.startsWith('-')?-1:1);
    }).slice(skip,skip+limit),
  };
}

const common={status:'released',production_method:'assembly_build',output_warehouse_name:'Cold room',production_date:'2026-12-03'};
const orders=[
  {...common,id:'draft',status:'draft',completed_at:'2027-01-01'},
  {...common,id:'traditional',production_method:'other',completed_at:'2027-01-01'},
  {...common,id:'old',batch_number:'Older batch',created_date:'2026-12-04T12:00:00Z',updated_date:'2026-12-20T10:00:00Z'},
  ...['A','B'].map((id,index)=>({...common,id,assembly_build_id:'new-build',order_number:'MO-'+id,batch_number:'Multi-product batch',product_name:id,actual_output:3+index,total_material_cost:50,notes:'Checked',assembly_build_correction_reason:'Miscount',assembly_build_correction_revision:1,production_date:'2026-11-30',completed_at:'2026-12-05T09:30:00Z'})),
];
const stores={
  ProductionOrder:store(orders),
  ProductionMaterial:store([{id:'milk',production_order_id:'A',consumed_quantity:4,material_name:'Milk'}]),
  AuditLog:store([{id:'new-build',user_name:'Production Manager',assembly_build_result:{orders:[{id:'A',quantity:2,unit:'ea'}]}}]),
};

test('latest assembly uses the original posting instant and includes every sibling output',async()=>{
  const {batch}=await assemblyBatchHistory(stores,{latest:true});
  assert.equal(batch.batch_number,'Multi-product batch');
  assert.deepEqual(batch.outputs.map(o=>o.id),['A','B']);
  assert.deepEqual((await assemblyBatchHistory(stores,{from:'2026-11-01',to:'2026-11-30'})).batches.map(b=>b.batch_number),['Multi-product batch']);
  assert.deepEqual((await assemblyBatchHistory(stores,{from:'2026-12-03',to:'2026-12-03'})).batches.map(b=>b.batch_number),['Older batch']);
  await assert.rejects(assemblyBatchHistory(stores,{from:'2026-12-10',to:'2026-11-01'}));
  const legacy={...common,id:'legacy',created_date:'2026-12-10T09:30:00Z'};
  assert.equal((await assemblyBatchHistory({...stores,ProductionOrder:store([...orders,legacy])},{latest:true})).batch.order_id,'legacy');
});

test('opening a sibling shows corrected production figures, input lines and the original poster',async()=>{
  const {batch}=await assemblyBatchHistory(stores,{orderId:'B'});
  assert.equal(batch.posted_by,'Production Manager');
  assert.equal(batch.outputs[0].quantity,3);
  assert.equal(batch.outputs[0].unit,'ea');
  assert.equal(batch.materials[0].quantity,4);
  assert.equal(batch.correction_reason,'Miscount');
  await assert.rejects(assemblyBatchHistory(stores,{orderId:'traditional'}),/not found/);
});
