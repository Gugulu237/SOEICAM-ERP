import {readRecords} from './commercial-workspace.js';
import {journalCents,journalDate} from './journal-validation.js';

const uncertain=()=>Error('The stock history cannot verify this lot and its cost on the selected delivery date.');
const lotKey=row=>JSON.stringify([row.lot_number||'',row.expiry_date||'',row.production_order_id||'',row.batch_number||'']);
function units(value) {
  const number=Number(value),n=Math.round(number*1000);
  if(value==null||!Number.isSafeInteger(n)||n<0||Math.abs(number*1000-n)>0.00001)throw uncertain();
  return n;
}
function cents(value) {
  if(value==null)throw uncertain();
  try{return journalCents(value);}catch{throw uncertain();}
}
// Match the carrying-value release policy of stockIssue, including the final cent.
function release(balance,quantity,value) {
  if(quantity<=0||quantity>balance.quantity||value>balance.value)throw uncertain();
  const expected=Number((2n*BigInt(balance.value)*BigInt(quantity)+BigInt(balance.quantity))/(2n*BigInt(balance.quantity)));
  if(expected!==value)throw uncertain();
  balance.quantity-=quantity;balance.value-=value;
}
function credit(balance,q,v) {
  balance.quantity+=q;balance.value+=v;
  if(!Number.isSafeInteger(balance.quantity)||!Number.isSafeInteger(balance.value))throw uncertain();
}

// The normal stock issue chooses exact lots using today's physical balances.
// For an earlier delivery, prove those same lots and the same cents were
// available then. Replaying intervening issues must preserve their posted costs.
export async function verifyBackdatedReplacementLots(s,{productId,warehouseId,date,today,recordId}) {
  const [moves,balances]=await Promise.all([
    readRecords(s.StockMovement,{product_id:productId,status:'approved',$or:[{source_warehouse_id:warehouseId},{destination_warehouse_id:warehouseId}]}),
    readRecords(s.StockBalance,{product_id:productId,warehouse_id:warehouseId}),
  ]);
  const candidates=moves.filter(m=>m.document_type==='SpoilageRecord'&&m.document_id===recordId);
  if(!candidates.length||new Set(candidates.map(lotKey)).size!==candidates.length)throw uncertain();
  for(const physical of candidates){
    const key=lotKey(physical),matches=balances.filter(b=>lotKey(b)===key);
    if(matches.length!==1)throw uncertain();
    const balance=matches[0],history=moves.filter(m=>lotKey(m)===key&&m.id!==physical.id);
    const days=new Map(),later=[];
    for(const m of history){
      if((m.qc_status||'approved')!=='approved'||m.inventory_recovery_disposition||m.degustation_appropriation_id||
        !m.document_type||!m.document_id||!m.movement_type||m.source_warehouse_id===m.destination_warehouse_id)throw uncertain();
      const day=journalDate(m.movement_date),q=units(m.quantity),v=cents(m.total_value);
      if(day>today||!q)throw uncertain();
      const incoming=m.destination_warehouse_id===warehouseId;
      if(day<=date){
        if(!days.has(day))days.set(day,{quantity:0,value:0});
        credit(days.get(day),incoming?q:-q,incoming?v:-v);
      }else later.push({day,q,v,incoming,id:m.id,at:m.created_date||''});
    }
    const original={quantity:0,value:0};
    for(const day of [...days.keys()].sort()){
      const net=days.get(day);credit(original,net.quantity,net.value);
      if(original.quantity<0||original.value<0||(!original.quantity&&original.value))throw uncertain();
    }
    const corrected={...original};
    release(corrected,units(physical.quantity),cents(physical.total_value));
    later.sort((a,b)=>a.day.localeCompare(b.day)||a.at.localeCompare(b.at)||a.id.localeCompare(b.id));
    for(const move of later){
      if(move.incoming){
        // A later receipt at a different unit value would silently reprice
        // intervening issues. A backdated supply cannot revalue those journals.
        if(!original.quantity||BigInt(move.v)*BigInt(original.quantity)!==BigInt(original.value)*BigInt(move.q)||
          corrected.quantity&&BigInt(move.v)*BigInt(corrected.quantity)!==BigInt(corrected.value)*BigInt(move.q))throw uncertain();
        credit(original,move.q,move.v);credit(corrected,move.q,move.v);
      }else {release(original,move.q,move.v);release(corrected,move.q,move.v);}
    }
    if(corrected.quantity!==units(balance.quantity)||corrected.value!==cents(balance.total_value))throw uncertain();
  }
}
