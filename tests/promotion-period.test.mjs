import test from 'node:test';
import assert from 'node:assert/strict';
import {initialPromotionPeriod,promotionPeriodRange} from '../src/lib/promotion-period.js';
test('preset periods include today and observe calendar week, month and year boundaries',()=>{
  const range=(preset,today,other={})=>promotionPeriodRange({preset,...other},today);
  assert.deepEqual(promotionPeriodRange(initialPromotionPeriod('2026-11-28'),'2026-11-28'),{from:'2026-11-01',to:'2026-11-28'});
  assert.deepEqual(range('week','2026-11-01'),{from:'2026-10-26',to:'2026-11-01'});
  assert.deepEqual(range('previous_month','2026-01-01'),{from:'2025-12-01',to:'2025-12-31'});
  assert.deepEqual(range('quarter','2026-11-28'),{from:'2026-10-01',to:'2026-11-28'});
  assert.deepEqual(range('select_month','2026-11-28',{month:'2024-02'}),{from:'2024-02-01',to:'2024-02-29'});
  assert.equal(range('select_month','2026-11-28',{month:'2026-12'}),null);
  assert.equal(range('custom','2026-11-28',{from:'2026-02-29',to:'2026-03-01'}),null);
  assert.equal(range('custom','2026-11-28',{from:'2026-11-15',to:'2026-11-14'}),null);
  assert.deepEqual(range('custom','2026-11-28',{from:'2026-11-14',to:'2026-11-14'}),{from:'2026-11-14',to:'2026-11-14'});
});
