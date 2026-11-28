import test from 'node:test';
import assert from 'node:assert/strict';
import { guardMutation, recordScope } from '../src/server/access.js';
import { FEATURE_AUTHORITY } from '../src/server/domain/roles.js';
import { matches } from './helpers/commercial-supply.mjs';

const gm = { user:{ id:'gm',role:'admin' },role:'admin' };

test('generic writes cannot forge or modify delayed replacement evidence', () => {
  const batchId = 'ORD-' + 'a'.repeat(64);
  const records = [
    ['AuditLog', { id:batchId }],
    ['AuditLog', { module:'outlet_replacements' }],
    ['AuditLog', { action:'record_outlet_replacement_delivery' }],
    ['AuditLog', { entity_type:'OutletReplacementDelivery' }],
    ['AuditLog', { outlet_replacement_record:{ lines:[] } }],
    ['AuditLog', { action:'review_outlet_replacement' }],
    ['AuditLog', { id:'OER-RV-' + 'b'.repeat(64) }],
    ['SpoilageRecord', { record_type:'outlet_replacement_delivery' }],
    ['SpoilageRecord', { outlet_replacement_batch_id:batchId }],
    ['StockMovement', { outlet_replacement_receipt_line_id:'line' }],
  ];
  for (const [entity, record] of records) {
    assert.throws(() => guardMutation(gm,entity,'create',record), { status:403 });
    assert.throws(() => guardMutation(gm,entity,'update',{ notes:'edited' },record), { status:403 });
    assert.throws(() => guardMutation(gm,entity,'delete',{},record), { status:403 });
  }
});

test('a delegated feature cannot read raw delivery audits or source costs through lists and aggregates', async () => {
  const delegated = { role:'admin',user:{id:'staff',role:'user',[FEATURE_AUTHORITY]:{module:'admin',role:'admin'}},
    employee:{id:'employee',user_id:'staff',role:'employee',status:'active',allowed_modules:['admin']} };
  for(const operation of ['get','list','filter','count','aggregate']) {
    const scope = await recordScope(delegated,'AuditLog',operation,{});
    for(const module of ['outlet_replacements','outlet_expiry'])assert.equal(matches({module},scope),false);
    assert.equal(matches({module:'quality'},scope),true);
    assert.deepEqual(await recordScope(gm,'AuditLog',operation,{}),{});
  }
});
