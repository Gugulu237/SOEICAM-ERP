import {requireAccountantStock} from './accountant-stock-access.js';
import {verifyCentralDegustationEvent} from './central-degustation.js';
import {verifyOutletExpiryEvent} from './outlet-expiry-receipts.js';
import {dateRangeQuery} from '../../lib/record-period-query.js';

const expiry='record_outlet_expiry_receipt', tasting='record_central_degustation', limit=8;
const summary=line=>({name:line.product_name,quantity:line.quantity,...(line.unit?{unit:line.unit}:{})});

async function recentRecord(stores,event){
  const isReturn=event.action===expiry,kind=isReturn?'return':'tasting';
  try{
    const row=isReturn?await verifyOutletExpiryEvent(stores,event):await verifyCentralDegustationEvent(stores,event);
    const lines=row.lines.map(line=>({...summary(line),...(isReturn?{recovered:line.recovered.map(summary)}:{})}));
    return {
      id:row.id,kind,date:row.date,reference:row.reference,
      recorded_by_name:row.recorded_by_name||event.user_name||row.recorded_by,
      point:isReturn?row.location_name||row.customer_name:row.customer_name,
      quantity:Math.round(lines.reduce((total,line)=>total+Number(line.quantity),0)*1000)/1000,
      lines,
      ...(isReturn?{
        expense:row.expired_loss,original_cost:row.original_cost,recovered_value:row.recovered_value,
        warehouse:row.warehouse_name,journal_id:row.journal_id,journal_number:row.journal_number,
      }:{
        expense:row.cost,previously_expensed:row.source==='previously_expensed',
        journal_id:row.journal?.id||'',journal_number:row.journal?.journal_number||'',
      }),
    };
  }catch(error){
    // Preserve the receipt's place in the register but withhold unverified
    // quantities, values and links. Infrastructure errors should remain retryable.
    if(error.status===409)return {id:event.id,kind,needs_review:true};
    throw error;
  }
}

export async function accountantStockRegister(client,user,{from='',to='',page=0}={}){
  await requireAccountantStock(client,user);
  const stores=client.asServiceRole.entities;
  if(!Number.isSafeInteger(page)||page<0||!Number.isSafeInteger(page*limit))throw Error('Invalid register page.');
  const range=dateRangeQuery({from,to});
  const filtered=Boolean(from||to);
  const events=await stores.AuditLog.filter({audit_source:'server_verified',$or:[
    {action:expiry,module:'outlet_expiry',entity_type:'OutletExpiryReceipt',...(filtered&&{outlet_expiry_date:range})},
    {action:tasting,module:'inventory',entity_type:'StockMovement',...(filtered&&{central_degustation_date:range})},
  ]},'-created_date',limit+1,page*limit);
  return {records:await Promise.all(events.slice(0,limit).map(event=>recentRecord(stores,event))),hasMore:events.length>limit};
}
