import {businessDate} from '../../lib/business-date.js';
import {validPostingRuleAccount} from '../../lib/posting-rule-types.js';
import {stockUnit} from '../../lib/item-units.js';
import {finishedProduct} from './commercial-rules.js';
import {readRecords,rowsByIds} from './commercial-workspace.js';
import {postJournal,stockIssue} from './field-ops.js';
import {journalCents,journalDate} from './journal-validation.js';
import {nonSaleInventoryExpenseAccount} from './non-sale-inventory-expense.js';
import {centralReplacementWarehouse} from './sales-stock-source.js';
import {loadOutletReplacementRows} from './outlet-replacement-obligations.js';
import {requireOutletReplacementDelivery} from './outlet-replacement-access.js';
import {verifyBackdatedReplacementLots} from './outlet-replacement-historical-stock.js';

import {replacementDigest as digest, checkedReplacementBatch as checkedBatch, replacementEvidenceHash as signature, verifyOutletReplacementEvidence} from './outlet-replacement-evidence.js';

const recordType='outlet_replacement_delivery', action='record_outlet_replacement_delivery';
const sourceModule='field_returns', documentType='SpoilageRecord';
const conflict=message=>Object.assign(Error(message),{status:409});
const invalid=()=>conflict('Reconcile the replacement delivery, its stock issues and its journal before continuing.');
const oversupply=()=>conflict('Enter the quantities actually delivered, up to the outstanding balance for this sales point.');
const onlyKeys=(row,keys)=>row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(key=>keys.includes(key));
const keyText=value=>value.trim().normalize('NFKC').replace(/\s+/gu,' ').toLowerCase();
function text(value,max,optional=false) {
  if(value==null&&optional)return '';
  if(typeof value!=='string'||value.length>max||(!optional&&!value.trim()))throw Error('Enter valid replacement delivery details.');
  return value.trim();
}
function request(body) {
  if(!onlyKeys(body,['action','requestKey','pointKey','reference','date','lines'])||!Array.isArray(body.lines)||!body.lines.length||body.lines.length>50)
    throw Error('Choose between one and 50 outstanding return lines.');
  const lines=body.lines.map(row=>{
    if(!onlyKeys(row,['receipt_line_id','quantity'])||!['number','string'].includes(typeof row.quantity)||
      !/^\d+$/.test(String(row.quantity))||!Number.isSafeInteger(Number(row.quantity))||Number(row.quantity)<1||Number(row.quantity)>1e8)throw oversupply();
    return {receipt_line_id:text(row.receipt_line_id,200),quantity:Number(row.quantity)};
  }).sort((a,b)=>a.receipt_line_id.localeCompare(b.receipt_line_id));
  if(new Set(lines.map(row=>row.receipt_line_id)).size!==lines.length)throw oversupply();
  return {requestKey:text(body.requestKey,160),pointKey:text(body.pointKey,215),reference:text(body.reference,200,true),
    date:body.date==null||body.date===''?'':journalDate(body.date),lines};
}

// Outstanding quantities are released only against the immutable record, its actual
// outgoing lots and a posted, unreversed cost journal. This also verifies retries.
export async function verifyOutletReplacementDelivery(stores,record,preloadedBatch) {
  const s=stores;
  if(!record?.outlet_replacement_batch_id)throw invalid();
  const [event,moves,headers,journalLines]=await Promise.all([
    preloadedBatch??s.AuditLog.get(record.outlet_replacement_batch_id),
    readRecords(s.StockMovement,{document_type:documentType,document_id:record.id}),
    readRecords(s.JournalEntry,{source_document_type:documentType,source_document_id:record.id}),
    readRecords(s.JournalLine,{journal_id:record.journal_id}),
  ]);
  return verifyOutletReplacementEvidence(record,event,moves,headers,journalLines);
}

function response(batch,reused) {
  return {id:batch.id,reference:batch.reference,date:batch.date,point_key:batch.point_key,reused,
    lines:batch.lines.map(({id,receipt_line_id,product_id,quantity})=>({id,receipt_line_id,product_id,quantity}))};
}

async function issueLine(svc,user,line,point,warehouse,date,reference,batchId,expense) {
  const s=svc.entities,{obligation,product,inventory}=line;
  const base={record_type:recordType,record_number:reference,reported_date:date,point_key:point.key,customer_id:point.customer_id,
    customer_name:point.customer_name,location_id:point.location_id||'',location_name:point.name,recorded_by:user.id,
    outlet_replacement_receipt_id:obligation.receipt_id,outlet_replacement_receipt_line_id:line.receipt_line_id,
    outlet_replacement_batch_id:batchId,product_id:product.id,product_name:product.name,quantity:line.quantity,unit:stockUnit(product)};
  const pending=await s.SpoilageRecord.create(base);
  const issue=await stockIssue(svc,{productId:product.id,productName:product.name,warehouseId:warehouse.id,quantity:line.quantity,
    movementType:'promotional_issue',documentType,documentId:pending.id,movementDate:date,saleableOnly:true,
    preserveRecordedValue:true,excludeAppropriated:true,reason:'Replacement delivered against collected return '+obligation.receipt_id});
  if(!issue.layers.length||issue.layers.some(l=>l.totalValue==null||journalCents(l.totalValue)<=0))throw Error('Review the carrying value of the finished goods before delivering replacements.');
  if(date<businessDate())await verifyBackdatedReplacementLots(s,{productId:product.id,warehouseId:warehouse.id,date,today:businessDate(),recordId:pending.id});
  const {journal,reused}=await postJournal(svc,{entryDate:date,sourceModule,sourceDocumentType:documentType,sourceDocumentId:pending.id,
    description:'Replacement delivery '+reference+' / '+point.name,userId:user.id,lines:[
      {account_id:expense.id,debit:issue.totalValue,credit:0,description:'Cost of no-charge replacement'},
      {account_id:inventory.id,debit:0,credit:issue.totalValue,description:'Fresh inventory issued for replacement'},
    ]});
  if(reused)throw invalid();
  const movements=await readRecords(s.StockMovement,{document_type:documentType,document_id:pending.id});
  const tagged=[];
  for(const move of movements)tagged.push(await s.StockMovement.update(move.id,{journal_id:journal.id,inventory_account_id:inventory.id,
    recorded_by:user.id,customer_id:point.customer_id,location_id:point.location_id||'',outlet_replacement_batch_id:batchId,
    outlet_replacement_receipt_line_id:line.receipt_line_id}));
  if(!tagged.length||tagged.reduce((n,m)=>n+journalCents(m.total_value),0)!==journalCents(issue.totalValue))throw invalid();
  const record=await s.SpoilageRecord.update(pending.id,{status:'replaced',replaced_by:user.id,replaced_at:new Date().toISOString(),
    replacement_date:date,replacement_receipt_reference:reference,replacement_warehouse_id:warehouse.id,replacement_cost:issue.totalValue,
    unit_cost:issue.totalValue/line.quantity,total_value:issue.totalValue,exchange_packaging_replacement_product_id:product.id,
    exchange_packaging_replacement_quantity:line.quantity,exchange_packaging_replacement_expense_account_id:expense.id,
    replacement_inventory_account_id:inventory.id,journal_id:journal.id,journal_number:journal.journal_number});
  return {id:record.id,receipt_line_id:line.receipt_line_id,product_id:product.id,quantity:line.quantity,evidence_hash:signature(record,tagged,journal)};
}

// Called inside the request route's serializable write transaction. Every original
// receipt line is reloaded and checked in this transaction before stock is issued.
export async function recordOutletReplacementDelivery(client,user,body) {
  const input=request(body),{point,policy}=await requireOutletReplacementDelivery(client,user,input.pointKey);
  const svc=client.asServiceRole,s=svc.entities,id='ORD-'+digest([user.id,input.requestKey]);
  const fingerprint=digest(input),event=await s.AuditLog.get(id);
  if(event){
    const batch=checkedBatch(event);
    if(batch.recorded_by!==user.id||batch.fingerprint!==fingerprint)throw conflict('This request key was already used for a different replacement delivery.');
    const saved=await readRecords(s.SpoilageRecord,{outlet_replacement_batch_id:id});
    if(saved.length!==batch.lines.length)throw invalid();
    for(const row of saved)await verifyOutletReplacementDelivery(s,row,event);
    return response(batch,true);
  }
  const date=input.date||businessDate();
  if(date>businessDate()||date<policy.effective_date)throw Error('Choose a delivery date from the inventory activation date through today.');
  const reference=input.reference||id.slice(0,16).toUpperCase();
  const [existing,sameReference,periods,obligations,warehouses,treasury]=await Promise.all([
    readRecords(s.SpoilageRecord,{outlet_replacement_batch_id:id}),
    readRecords(s.AuditLog,{action,outlet_replacement_point_key:point.key,outlet_replacement_reference_key:keyText(reference)}),
    readRecords(s.AccountingPeriod,{start_date:{$lte:date},end_date:{$gte:date}}),
    loadOutletReplacementRows(s,{receiptLineIds:input.lines.map(l=>l.receipt_line_id),pointKey:point.key}),
    readRecords(s.Warehouse),readRecords(s.TreasuryAccount),
  ]);
  if(existing.length)throw invalid();
  if(sameReference.length)throw conflict('This delivery reference is already recorded for this sales point.');
  if(periods.some(p=>['locked','closed'].includes(p.status)))throw Error('The accounting period for this delivery is closed or locked.');
  const warehouse=centralReplacementWarehouse(warehouses,policy);
  if(!warehouse)throw Error('Choose one designated finished-goods replacement warehouse in inventory.');
  const byId=new Map(obligations.map(row=>[row.id,row]));
  const lines=input.lines.map(row=>{
    const obligation=byId.get(row.receipt_line_id);
    if(!obligation||obligation.point_key!==point.key||!['pending','partial'].includes(obligation.status)||
      !Number.isSafeInteger(obligation.remaining_quantity)||row.quantity>obligation.remaining_quantity)throw oversupply();
    if(date<(obligation.eligible_from||obligation.date))throw Error('The delivery must be on or after the collection or its confirmed replacement review.');
    return {...row,obligation};
  });
  const products=new Map((await rowsByIds(s.Product,'id',lines.map(l=>l.obligation.product_id))).map(p=>[p.id,p]));
  const needsDefault=[...products.values()].some(p=>!p.inventory_account_id);
  const rules=needsDefault?await readRecords(s.PostingRule,{rule_key:'finished_goods_inventory',is_active:true}):[];
  if(needsDefault&&rules.length!==1)throw Error('Configure one active finished-goods inventory posting rule.');
  const accounts=new Map((await rowsByIds(s.Account,'id',[...products.values()].map(p=>p.inventory_account_id||rules[0]?.account_id))).map(a=>[a.id,a]));
  for(const line of lines){
    const product=products.get(line.obligation.product_id);
    if(!product||!finishedProduct(product)||product.is_active===false||product.item_removed_at||product.configuration_status==='draft')
      throw Error('Choose an active finished product for each replacement.');
    const inventory=accounts.get(product.inventory_account_id||rules[0]?.account_id);
    if(!validPostingRuleAccount(inventory,'finished_goods_inventory')||inventory.is_control_account||inventory.is_treasury||
      inventory.account_number==='1050'||treasury.some(t=>t.gl_account_id===inventory.id))
      throw Error('Review the finished-goods inventory account before recording a customer replacement.');
    Object.assign(line,{product,inventory});
  }
  const expense=await nonSaleInventoryExpenseAccount(s,'customer_replacement_expense'),posted=[];
  for(const line of lines)posted.push(await issueLine(svc,user,line,point,warehouse,date,reference,id,expense));
  const batch={id,reference,date,point_key:point.key,recorded_by:user.id,fingerprint,lines:posted};
  await s.AuditLog.create({id,action,module:'outlet_replacements',entity_type:'OutletReplacementDelivery',entity_id:id,
    user_id:user.id,audit_source:'server_verified',description:'Replacement delivery '+reference+' / '+point.name,
    outlet_replacement_point_key:point.key,outlet_replacement_reference_key:keyText(reference),outlet_replacement_date:date,
    outlet_replacement_record:batch,outlet_replacement_checksum:digest(batch)});
  return response(batch,false);
}
