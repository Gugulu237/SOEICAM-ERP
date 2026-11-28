import assert from 'node:assert/strict';
import test from 'node:test';
import { batchTraceAction } from '../src/server/domain/batch-trace.js';
import { fixture, user } from './helpers/cashier.mjs';
import { act, fourStageFixture, readyToPack } from './helpers/four-stage-yogurt.mjs';
import { batchExpiryDate } from '../src/lib/production-batch.js';

test('historical phased output keeps its recorded expiry even after its stock is depleted', async () => {
  const { client, entities } = await fixture();
  await entities.Employee.update('cashier', { role:'production_manager' });
  const second = await entities.Product.create({ name:'Strawberry 500 g', shelf_life_days:30 });
  const batch = '0128/A';
  const outputs = [
    { product_id:'product-a', product_name:'Nature', quantity:5, expiry_date:'2024-03-02' },
    { product_id:second.id, product_name:second.name, quantity:7, expiry_date:'2024-03-09' },
  ];
  const order = await entities.ProductionOrder.create({
    recipe_kind:'yogurt_phased_v1', product_id:'product-a', batch_number:batch, status:'released',
    production_date:'2024-02-17', yogurt_plan:{outputs}, yogurt_outputs:outputs,
  });
  const catalogue = await batchTraceAction(client, user, { action:'batchCatalogue', term:batch });
  assert.equal(catalogue.batches.length, 2);
  const secondRow = catalogue.batches.find(row => row.product_id === second.id);
  const trace = await batchTraceAction(client, user, { action:'batchTrace', productId:second.id, lotNumber:batch });
  assert.equal(trace.backward.order.id, order.id);
  assert.equal(trace.backward.order.expiry_date, '2024-03-09');
  assert.equal(trace.lot.expiry_date, secondRow.expiry_date);
  assert.equal(trace.warnings.length, 0);
});

test('phased batches keep the printed number and one expiry through planning, packaging and lot trace', async () => {
  const f = await fourStageFixture({flavors:['Nature','Fraise'], bucketsPerProduct:1, createOrder:false});
  const [first,second] = f.products;
  await f.entities.Product.update(first.id,{shelf_life_days:7});
  await f.entities.Product.update(second.id,{shelf_life_days:0});
  const request = { plan:{...f.plan,batch_number:'00077/A'}, status:'awaiting_approval', requestKey:crypto.randomUUID() };
  f.order = (await act(f,'saveYogurtPlan',request)).order;
  assert.equal(f.order.batch_number,'00077/A');
  assert.equal(f.order.expiry_date,batchExpiryDate(f.plan.production_date));
  assert.equal(f.order.yogurt_expiries,undefined);
  assert.equal((await act(f,'saveYogurtPlan',{...request,orderId:undefined})).reused,true);
  await assert.rejects(act(f,'saveYogurtPlan',{...request,orderId:undefined,plan:{...request.plan,batch_number:'00078/A'}}),/reference|another plan/i);
  await readyToPack(f);
  const body = { outputs:f.plan.outputs, warehouseId:f.cold.id, lossReason:'Filling residue', lossAccountId:'expense' };
  const otherLot = await f.entities.StockMovement.create({product_id:second.id, lot_number:f.order.batch_number,
    expiry_date:'2023-12-01', quantity:1, movement_type:'purchase_receipt', destination_warehouse_id:f.cold.id, status:'approved'});
  const before = structuredClone(f.rows);
  await assert.rejects(act(f,'completeYogurtPackaging',body),/batch|lot/i);
  assert.deepEqual(f.rows,before);
  await f.entities.StockMovement.deleteMany({id:otherLot.id});
  await act(f,'completeYogurtPackaging',body);
  const balances = await f.entities.StockBalance.filter({production_order_id:f.order.id});
  assert.equal(balances.length, 2);
  for (const lot of balances) {
    assert.equal(lot.lot_number,f.order.batch_number);
    assert.equal(lot.batch_number,f.order.batch_number);
    const trace=await batchTraceAction(f.client,user,{action:'batchTrace',productId:lot.product_id,lotNumber:lot.lot_number});
    assert.equal(trace.backward.order.id,f.order.id);
    assert.equal(trace.lot.expiry_date,f.order.expiry_date);
    assert.equal(lot.expiry_date,f.order.expiry_date);
  }
});

test('a legacy yogurt plan retains the dates saved for each product when submitted and packaged', async () => {
  const f = await fourStageFixture({flavors:['Nature','Fraise'], bucketsPerProduct:1, createOrder:false});
  const request = { plan:{...f.plan,batch_number:'F-LEGACY'}, status:'draft', requestKey:crypto.randomUUID() };
  f.order = (await act(f,'saveYogurtPlan',request)).order;
  const legacy = f.products.map((p,index) => {
    const expiry = new Date(f.plan.production_date + 'T00:00:00Z');
    expiry.setUTCDate(expiry.getUTCDate() + 12 + index);
    return {product_id:p.id, expiry_date:expiry.toISOString().slice(0,10), shelf_life_days:12+index};
  });
  await f.entities.ProductionOrder.update(f.order.id,{expiry_date:null,yogurt_expiries:legacy});
  const submitted = await act(f,'saveYogurtPlan',{plan:f.plan,status:'awaiting_approval',requestKey:crypto.randomUUID()});
  assert.deepEqual(submitted.order.yogurt_expiries,legacy);
  assert.equal(submitted.order.batch_number,'F-LEGACY');
  await readyToPack(f);
  await act(f,'completeYogurtPackaging',{outputs:f.plan.outputs,warehouseId:f.cold.id,lossReason:'Filling residue',lossAccountId:'expense'});
  for (const old of legacy) {
    const [lot]=await f.entities.StockBalance.filter({production_order_id:f.order.id,product_id:old.product_id});
    assert.equal(lot.expiry_date,old.expiry_date);
    assert.equal(lot.lot_number,'F-LEGACY');
  }
});
