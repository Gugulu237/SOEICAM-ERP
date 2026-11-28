import {readRecords} from './commercial-workspace.js';

// These sale costs have already been transferred to Expired Loss and, where
// applicable, to packaging inventory. A later sale reversal or retrospective
// issue revaluation must first reconcile the dependent receipt.
export function assertNoOutletExpiryAllocation(receipts,{journalId,sourceType,sourceId,movementIds=[]}) {
 const issues=new Set(movementIds);
 const linked=receipts.find(row=>row.record_type==='outlet_expiry_receipt'&&row.status==='written_off'&&Array.isArray(row.cost_allocations)&&row.cost_allocations.some(layer=>
  (journalId&&layer.journal_id===journalId)||(sourceId&&layer.source_type===sourceType&&layer.source_id===sourceId)||issues.has(layer.movement_id)));
 if(linked)throw Object.assign(Error('Reconcile outlet expiry receipt '+(linked.receipt_reference||linked.record_number||linked.id)+' before changing its original sale cost.'),{status:409});
}

export const expiryReferenceKey=value=>String(value||'').trim().normalize('NFKC').replace(/\s+/gu,' ').toLowerCase();

// Legacy workflows sometimes store a branch as the parent's delivery point,
// or store the customer's generated main-address location. Match both shapes
// without rejecting the same reference used at an unrelated branch.
export async function assertNotAccountantReceipt(stores,customer,locationId,reference) {
 const ref=expiryReferenceKey(reference);
 if(!ref||!customer?.id)return;
 const matches=await readRecords(stores.SpoilageRecord,{record_type:'outlet_expiry_receipt',outlet_expiry_reference_key:ref,status:'written_off'});
 if(!matches.length)return;
 const keys=new Set();
 if(!locationId||locationId===customer.id)keys.add('customer:'+customer.id);
 else {
  const [location,branch]=await Promise.all([stores.CustomerLocation.get(locationId),stores.Customer.get(locationId)]);
  if(branch?.parent_id===customer.id)keys.add('customer:'+branch.id);
  if(location?.customer_id===customer.id){keys.add('location:'+location.id);if(location.customer_reporting_point||location.field_main_address)keys.add('customer:'+customer.id);}
 }
 if(matches.some(r=>keys.has(r.point_key)))throw Object.assign(Error('This receipt reference is already recorded as an outlet expiry collection. Check that receipt before recording an exchange.'),{status:409});
}
