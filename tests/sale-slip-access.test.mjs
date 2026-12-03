import test from 'node:test';
import assert from 'node:assert/strict';
import { guardMutation, visibleRecord, recordScope } from '../src/server/access.js';
import { FEATURE_AUTHORITY } from '../src/server/domain/roles.js';

const gm = {user:{id:'gm',role:'admin'},role:'admin'};
const staff = (id, role='employee') => ({user:{id,role:'user'}, role,
  employee:{id:`emp-${id}`,user_id:id,role,status:'active',allowed_modules:['sales']}});

test('only the posting workflow can attach photos, create claims or change recorded evidence', () => {
  for (const [entity,record] of [
    ['SalesOrder',{receipt_file_uris:['private/slip']}],
    ['SalesOrder',{sale_slip_policy:'private-sale-slip-v1'}],
    ['AuditLog',{id:'SLP-'+'a'.repeat(64)}],
    ['AuditLog',{module:'sale_slips'}],
    ['AuditLog',{action:'claim_sale_slip_photo'}],
    ['AuditLog',{sale_slip_file_id:'slip'}],
  ]) {
    assert.throws(()=>guardMutation(gm,entity,'create',record),{status:403});
    if (!record.receipt_file_uris) {
      assert.throws(()=>guardMutation(gm,entity,'update',{notes:'changed'},record),{status:403});
      assert.throws(()=>guardMutation(gm,entity,'delete',{},record),{status:403});
    }
  }
});

test('sale lists and single records return private photo references only to their authorized readers', async () => {
  const seller=staff('seller'), other=staff('other');
  other.user[FEATURE_AUTHORITY]={role:'admin',module:'sales'};
  for (const entity of ['FieldSale','SalesOrder','Invoice']) {
    const record={id:'sale',total:100,receipt_reference:'OLD-1',receipt_file_uris:['private/slip'],
      [entity==='FieldSale'?'commercial_id':'salesperson_id']:seller.employee.id};
    for (const granted of [seller, gm]) assert.deepEqual(visibleRecord(granted,entity,record).receipt_file_uris,['private/slip']);
    const projected=visibleRecord(other,entity,record);
    assert.equal(projected.receipt_file_uris,undefined);
    assert.equal(projected.total,100);
    assert.equal(projected.receipt_reference,'OLD-1');
    assert.equal(record.receipt_file_uris.length,1);
  }
  other.user[FEATURE_AUTHORITY]={role:'admin',module:'admin'};
  const scope=await recordScope(other,'AuditLog','aggregate',{});
  assert.ok(scope.module.$nin.includes('sale_slips'));
});
