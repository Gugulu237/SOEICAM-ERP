import test from 'node:test';
import assert from 'node:assert/strict';
import { outletStockSnapshot } from '../src/server/domain/outlet-stock.js';
import { outletExpiryProductBasis,allocateOutletExpiryCosts } from '../src/server/domain/outlet-expiry-costs.js';
import { outletPackagingComponents } from '../src/lib/outlet-expiry-packaging.js';

const date='2026-11-18', p={id:'fg',name:'500g citron',inventory_type:'assembly',unit_of_measure:'ea'};
const layer=(id,qty,cost,day)=>({product_id:'fg',source_type:'SalesOrder',source_id:'order-'+id,movement_id:id,journal_id:'journal-'+id,
  cogs_account_id:'cogs',quantity:qty,total_value:cost,date:day||date,lot_number:id});
const shelf=(total,remaining)=>({supplied_quantity:total,cumulative_supplied:remaining,display_quantity:remaining});
const allocate=(entry,quantity)=>allocateOutletExpiryCosts(null,null,date,[{product_id:'fg',quantity}],{basis:new Map([['fg',entry]])}).then(m=>m.get('fg'));

test('accountant receipt affects only its own outlet shelf and a later surplus observation cannot create returnable stock',()=>{
  const branches=['east','west'].map(id=>({id,customer_id:'parent'}));
  const orders=branches.map(l=>({id:'order-'+l.id,status:'delivered',location_id:l.id,customer_id:'parent',delivery_date:date}));
  const supplied={orders,orderLines:orders.map(o=>({product_id:p.id,order_id:o.id,unit:'ea',delivered_quantity:10})),products:[p],
    expiredReturns:[{record_type:'outlet_expiry_receipt',status:'written_off',point_key:'location:east',location_id:'east',customer_id:'parent',
      outlet_expiry_receipt_id:'receipt',reported_date:date,product_id:'fg',quantity:3}]};
  const at=(i,s=supplied)=>outletStockSnapshot(branches[i],date,s,{expiryHistory:true}).products[0];
  assert.equal(at(0).display_quantity,7);assert.equal(at(1).display_quantity,10);
  const after=at(0,{...supplied,reports:[{id:'report',location_id:'east',visit_date:date,report_type:'daily_sales',lines:[
    {product_id:p.id,quantity:42,expected_closing:2,cumulative_supplied:7}]}]});
  assert.equal(after.display_quantity,42);assert.equal(after.expiry_quantity_ceiling,2);
  const report=(type,seq,sold,quantity,expected)=>({id:'r'+seq,location_id:'east',visit_date:date,report_type:type,report_sequence:seq,
    lines:[{product_id:p.id,quantity,expected_closing:expected,cumulative_supplied:7,sold_quantity:sold}]});
  const retailAfterSurplus=at(0,{...supplied,reports:[report('retail_sale',1,1,6,6),report('delivery_shelf_check',2,0,10,6),
    report('retail_sale',3,1,9,9),report('daily_sales',4,3,9,4)]});
  assert.equal(retailAfterSurplus.expiry_quantity_ceiling,4,'daily totals include retail updates; the surplus cannot replace the three sold units');
  const alreadyGone=at(0,{...supplied,reports:[report('delivery_shelf_check',1,0,4,7),report('daily_sales',2,3,4,4)]});
  assert.equal(alreadyGone.expiry_quantity_ceiling,4,'a later daily summary may describe the same three units missing from a daytime count');
  for (const change of [{point_key:'location:west'},{status:'cancelled'},{outlet_expiry_receipt_id:''}]) {
    assert.equal(at(0,{...supplied,expiredReturns:[{...supplied.expiredReturns[0],...change}]}).display_quantity,10);
  }
});

test('original cost remainders reconcile to the cent over successive partial receipts',async()=>{
  const old=layer('one',3,100), allocations=[], receipts=[];
  for (let qty=3;qty;qty--) {
    const basis=outletExpiryProductBasis(shelf(3,qty),[old],receipts,[]);
    const valued=await allocate(basis,1);allocations.push(valued[0].value);
    receipts.push({quantity:1,cost_allocations:valued,outlet_expiry_receipt_id:'receipt'+qty,journal_id:'return-journal'+qty});
  }
  assert.deepEqual(allocations,[33.33,33.34,33.33]);
  assert.equal(outletExpiryProductBasis(shelf(3,0),[old],receipts,[]).available_quantity,0);
});

test('a prior partial return must agree with the original cost correction or replacement expense before more units can be collected',async()=>{
  const corrected={...layer('adjusted',3,60.03),basis_journal_id:'cost-correction'};
  const replacement={...layer('fresh',3,60),source_type:'SpoilageRecord',source_id:'exchange',
    cogs_account_id:undefined,basis_kind:'replacement',basis_account_id:'replacement-expense'};
  for(const [source,changes] of [
    [corrected,[{basis_journal_id:'another-correction'},{basis_journal_id:undefined}]],
    [replacement,[{basis_account_id:'another-expense'},{basis_kind:undefined,cogs_account_id:'replacement-expense'}]],
  ]){
    const [part]=await allocate(outletExpiryProductBasis(shelf(3,3),[source],[],[]),1);
    const resume=allocation=>outletExpiryProductBasis(shelf(3,2),[source],[{
      quantity:1,cost_allocations:[allocation],outlet_expiry_receipt_id:'posted-return',journal_id:'loss-journal',
    }],[]);
    assert.equal(resume(part).available_quantity,2);
    for(const fields of changes){
      const basis=resume({...part,...fields});
      assert.equal(basis.shelf_quantity,2);
      assert.equal(basis.available_quantity,0);
      await assert.rejects(allocate(basis,1),/Reconcile the original deliveries and earlier returns/);
    }
  }
});

test('a known sale return consumes that particular issue; FIFO never jumps over an unsupported delivery',async()=>{
  const cheap=layer('a',2,40,'2026-11-10'), dear=layer('b',2,90,'2026-11-11');
  const returned=[{...dear,quantity:2,date,reference:'ret'}];
  const actual=await allocate(outletExpiryProductBasis(shelf(4,2),[dear,cheap],[],returned),2);
  assert.deepEqual(actual.map(r=>[r.movement_id,r.value]),[['a',40]]);
  const unknown={...cheap,total_value:null,movement_id:'',cogs_account_id:''};
  const blocked=outletExpiryProductBasis(shelf(4,4),[unknown,dear],[],[]);
  assert.equal(blocked.shelf_quantity,4);assert.equal(blocked.available_quantity,0);await assert.rejects(allocate(blocked,1),/no verifiable/);
  const gap={...dear,total_value:null,movement_id:'',journal_id:'',review_journal_id:'source-journal'};
  const partlyAvailable=outletExpiryProductBasis(shelf(4,4),[gap,cheap],[],[]);
  assert.equal(partlyAvailable.available_quantity,2);
  assert.deepEqual(partlyAvailable.review_delivery,{source_type:gap.source_type,source_id:gap.source_id,date:gap.date,journal_id:'source-journal'});
  assert.equal((await allocate(partlyAvailable,2))[0].movement_id,cheap.movement_id);
  await assert.rejects(allocate(partlyAvailable,3),/no verifiable/);
  const reduced=outletExpiryProductBasis({...shelf(4,4),display_quantity:2},[dear,unknown],[],[]);
  assert.equal((await allocate(reduced,2))[0].value,90);
  const backdated=outletExpiryProductBasis(shelf(4,2),[dear,cheap],[],[],true);
  assert.equal(backdated.available_quantity,0);assert.match(backdated.cost_issue,/later shelf report/);
});

test('containers must be assembly components; purchases convert to stock units and unsupported values stay missing',()=>{
  const cup={id:'cup',name:'Pot',unit_of_measure:'ea',inventory_type:'packaging',purchase_price:92.50,purchase_to_storage_factor:10,inventory_account_id:'asset'};
  const sticker={...cup,id:'sticker',name:'Citron sticker'},components=[{product_id:cup.id,quantity:1},{product_id:sticker.id,quantity:1}];
  const result=outletPackagingComponents({components},[cup,sticker]);
  assert.deepEqual(result.map(r=>[r.product_id,r.unit_cost,r.per_unit]),[['cup',9.25,1]]);
  const incomplete=outletPackagingComponents({components},[{...cup,purchase_price:undefined},sticker])[0];
  assert.equal(incomplete.can_recover,false);assert.equal(incomplete.unit_cost,null);
});
