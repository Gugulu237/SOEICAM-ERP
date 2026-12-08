import assert from 'node:assert/strict';
import test from 'node:test';
import { assertUnusedProductionLots, printedBatchNumber, resolveProductionBatchNumber } from '../src/server/domain/production-batch-identity.js';
import catalog from '../src/server/generated/schema.json' with {type:'json'};
import { flattenRecord, splitRecord } from '../src/server/query.js';
import { normalizedRecord } from '../scripts/migration-lib.mjs';

const table = rows => ({ filter:async () => rows });

test('printed batch numbers preserve leading zeroes and label punctuation, and remain unique across runs', async () => {
  const stores={AuditLog:table([]),ProductionOrder:table([{id:'old-order',batch_number:'LOT 001/A-2'}])};
  assert.equal(printedBatchNumber(' 00001/A.2 '),'00001/A.2');
  assert.equal(printedBatchNumber('#00+a:7 [B] / 09'),'#00+a:7 [B] / 09');
  assert.throws(()=>printedBatchNumber('Lot\n012'),/printed batch number/);
  assert.throws(()=>printedBatchNumber(1),/printed batch number/);
  assert.throws(()=>printedBatchNumber('a'.repeat(81)),/printed batch number/);
  await assert.rejects(resolveProductionBatchNumber(stores,{printed:'lot 001/a-2'}),/already in use/);
  const existing={id:'old-order',batch_number:'LOT 001/A-2'};
  assert.equal(await resolveProductionBatchNumber(stores,{existing}),existing.batch_number);
  await assert.rejects(resolveProductionBatchNumber(stores,{existing,printed:'LOT 001/A-3'}),/cannot be changed/);
});

test('a historic receipt still reserves the selected product lot after it has been fully issued', async () => {
  const stores={StockBalance:table([]),StockMovement:table([{product_id:'nature',lot_number:'LOT (002)',quantity:10}])};
  await assert.rejects(assertUnusedProductionLots(stores,'Lot (002)',['nature','fraise']),/stock history/);
  await assertUnusedProductionLots(stores,'LOT (002)',['citron']);
  await assertUnusedProductionLots(stores,'LOT (003)',['nature']);
});

test('both logical exports and raw SQL backups preserve the unique batch owner on import', () => {
  const schema=catalog.ProductionOrder, label='0012/A', owner={id:'owner',batch_number:label};
  const child={id:'sibling',batch_number:null,extra_data:{production_method:'assembly_build',assembly_build_batch_owner_id:owner.id,assembly_build_batch_number:label}};
  const logical=flattenRecord(child);
  assert.equal(logical.batch_number,label);
  assert.deepEqual(normalizedRecord(logical,schema),normalizedRecord(child,schema));
  for (const backup of [logical,child]) {
    const {record,extra}=splitRecord(backup,schema,{importing:true});
    assert.equal(record.batch_number,null);
    assert.equal(extra.assembly_build_batch_number,label);
    assert.equal(extra.assembly_build_batch_owner_id,owner.id);
    assert.deepEqual(flattenRecord({...record,extra_data:extra}),logical);
  }
  assert.equal(splitRecord(owner,schema,{importing:true}).record.batch_number,label);
});
