import {createHash} from 'node:crypto';
import {businessDate} from '../../lib/business-date.js';
import {validPostingRuleAccount} from '../../lib/posting-rule-types.js';
import {requireAccountantStock} from './accountant-stock-access.js';
import {readRecords} from './commercial-workspace.js';
import {postJournal} from './field-ops.js';
import {journalDate,journalCents,checkedJournalLines,journalPayload} from './journal-validation.js';
import {loadOutletExpirySelection} from './outlet-expiry-workspace.js';
import {allocateOutletExpiryCosts} from './outlet-expiry-costs.js';

const documentType='OutletExpiryReceipt', sourceModule='outlet_expiry', receiptType='outlet_expiry_receipt';
const policy='outlet-expiry-receipt-v2', legacyPolicy='outlet-expiry-receipt-v1', ruleKey='expired_loss_expense', expenseName='Expired Loss', expenseNumber='EXPIRED-LOSS';
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const reconcile=()=>fail('Reconcile the original outlet expiry receipt, stock movements and journal before retrying.',409);
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const digest=value=>createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const textKey=value=>String(value||'').trim().normalize('NFKC').replace(/\s+/gu,' ').toLowerCase();
const pick=(row,fields)=>Object.fromEntries(fields.split(' ').filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]));
const sorted=rows=>[...rows].sort((a,b)=>a.id.localeCompare(b.id));
const sum=(left,right)=>{const result=left+right;if(!Number.isSafeInteger(result)||result<0||result>1e14)throw fail('The return exceeds the supported amount.');return result;};
const increment=(map,key,value)=>map.set(key,sum(map.get(key)||0,value));

function bounded(value,label,max,required=false){
 if(value==null&&!required)return '';
 if(typeof value!=='string'||value.length>max||required&&!value.trim())throw fail('Enter a valid '+label+'.');
 return value.trim();
}
function count(value,allowZero=false){
 if(!['number','string'].includes(typeof value)||typeof value==='string'&&!/^\d+$/.test(value.trim()))throw fail('Enter whole numbers for the items collected.');
 const n=Number(value);if(!Number.isSafeInteger(n)||n<(allowZero?0:1)||n>1e8)throw fail('Enter a valid whole number of items collected.');return n;
}
function fieldsOnly(row,keys){return row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(key=>keys.includes(key));}
function input(body){
 if(!fieldsOnly(body,['action','requestKey','customerId','locationId','date','reference','warehouseId','lines','usableConfirmed']))throw fail('Use the outlet expiry receipt form.');
 const requestKey=bounded(body.requestKey,'request key',160,true),customerId=bounded(body.customerId,'sales point',200,true),locationId=bounded(body.locationId,'sales point',200),warehouseId=bounded(body.warehouseId,'packaging store',200),reference=bounded(body.reference,'receipt reference',200);
 if(!Array.isArray(body.lines)||!body.lines.length||body.lines.length>50)throw fail('Choose between one and 50 returned products.');
 const lines=body.lines.map(row=>{
  if(!fieldsOnly(row,['product_id','quantity','replacement_due_quantity','recovered'])||row.recovered!=null&&(!Array.isArray(row.recovered)||row.recovered.length>40))throw fail('Choose the returned goods and the packaging actually recovered.');
  const quantity=count(row.quantity);
  const due=Object.hasOwn(row,'replacement_due_quantity')?count(row.replacement_due_quantity,true):undefined;
  if(due>quantity)throw fail('The number of replacements owed cannot exceed the quantity collected.');
  const seen=new Set(),recovered=[];
  for(const pkg of row.recovered||[]){
   if(!fieldsOnly(pkg,['product_id','quantity']))throw fail('Enter the recovered packaging counts.');
   const product_id=bounded(pkg.product_id,'packaging item',200,true),quantity=count(pkg.quantity,true);
   if(seen.has(product_id))throw fail('Enter each recovered packaging item once per product.');seen.add(product_id);
   if(quantity)recovered.push({product_id,quantity});
  }
  return {product_id:bounded(row.product_id,'finished product',200,true),quantity,...(due!==undefined&&{replacement_due_quantity:due}),recovered:recovered.sort((a,b)=>a.product_id.localeCompare(b.product_id))};
 }).sort((a,b)=>a.product_id.localeCompare(b.product_id));
 if(new Set(lines.map(row=>row.product_id)).size!==lines.length)throw fail('Enter each returned product once.');
 const recovery=lines.some(row=>row.recovered.length>0);
 if(recovery&&body.usableConfirmed!==true)throw fail('Confirm that the recovered packaging is clean and usable before adding it to inventory.');
 const date=body.date==null||body.date===''?'':journalDate(body.date);
 return {requestKey,customerId,locationId,date,reference,warehouseId:recovery?warehouseId:'',lines,usableConfirmed:recovery};
}

function postingAccount(account,treasury,rule){
 return validPostingRuleAccount(account,rule)&&!account.is_treasury&&!account.is_control_account&&account.account_number!=='1050'&&!treasury.some(row=>row.gl_account_id===account.id);
}
async function expiredLossAccount(s,accounts,treasury,userId){
 const rules=await readRecords(s.PostingRule,{rule_key:ruleKey});
 const matches=accounts.filter(row=>textKey(row.name)===textKey(expenseName)||textKey(row.account_number)===textKey(expenseNumber));
 if(matches.length>1||rules.length>1||rules.length&&(rules[0].is_active!==true||rules[0].account_id!==matches[0]?.id)||matches.length&&(textKey(matches[0].name)!==textKey(expenseName)||!postingAccount(matches[0],treasury,ruleKey)))throw fail('Review the dedicated Expired Loss expense account and posting rule before recording returns.');
 const account=matches[0]||await s.Account.create({account_number:expenseNumber,name:expenseName,account_type:'expense',normal_balance:'debit',financial_statement:'income_statement',cash_flow_category:'operating',currency:'XAF',balance:0,is_posting:true,is_active:true,is_system:true});
 if(!rules.length){
  await s.PostingRule.create({rule_key:ruleKey,label:expenseName,description:'Original cost of expired goods collected at sales points, less usable packaging recovered.',account_id:account.id,account_name:account.name,account_number:account.account_number,is_active:true});
  await s.AuditLog.create({action:'configure_expired_loss_expense',module:'accounting',entity_type:'Account',entity_id:account.id,user_id:userId,audit_source:'server_verified',description:'Mapped outlet expiry returns to the dedicated Expired Loss expense account.'});
 }
 return account;
}

const movementFields='id product_id product_name quantity total_value unit_cost lot_number qc_status status movement_type movement_date document_type document_id source_warehouse_id destination_warehouse_id inventory_account_id journal_id outlet_expiry_receipt_id outlet_expiry_spoilage_id recorded_by';
const spoilageFields='id record_type status product_id quantity replacement_due_quantity original_cost expired_loss recovered_value cost_allocations recovered reported_date recorded_by outlet_expiry_receipt_id point_key customer_id location_id receipt_reference journal_id';
const proofOf=(rows,fields)=>sorted(rows).map(row=>pick(row,fields));

async function verifyReceipt(s,event,userId,fingerprint,evidence){
 if(event.action!=='record_outlet_expiry_receipt'||event.module!==sourceModule||event.entity_type!==documentType||event.entity_id!==event.id||event.audit_source!=='server_verified'||event.user_id!==userId)throw reconcile();
 if(event.outlet_expiry_fingerprint!==fingerprint)throw fail('This request key belongs to another outlet expiry receipt. Refresh before recording a different return.',409);
 const proof=event.outlet_expiry_proof,record=proof?.record;
 if(!record||event.outlet_expiry_checksum!==digest(proof)||record.id!==event.id||![policy,legacyPolicy].includes(record.policy)||record.recorded_by!==userId)throw reconcile();
 const [journals,moves,spoilage,lines]=evidence??await Promise.all([readRecords(s.JournalEntry,{source_document_id:event.id,source_document_type:documentType}),readRecords(s.StockMovement,{document_id:event.id,document_type:documentType}),readRecords(s.SpoilageRecord,{outlet_expiry_receipt_id:event.id}),readRecords(s.JournalLine,{journal_id:record.journal_id})]);
 const journal=journals[0];
 if(journals.length!==1||journal.id!==record.journal_id||journal.status!=='posted'||journal.reversed_by_journal||journal.entry_date!==record.date||journal.source_module!==sourceModule||journal.posted_by!==userId||journal.journal_number!==record.journal_number||lines.some(row=>row.status!=='posted'))throw reconcile();
 try {
 const checked=checkedJournalLines(lines),payload=journalPayload({entryDate:journal.entry_date,description:journal.description,sourceModule,sourceDocumentType:documentType,lines:checked.lines});
 if(payload!==proof.journal_payload||payload!==journal.posting_payload||journalCents(checked.debit)!==journalCents(record.original_cost)||journalCents(journal.total_debit)!==journalCents(checked.debit)||journalCents(journal.total_credit)!==journalCents(checked.credit)||digest(proofOf(moves,movementFields))!==digest(proof.movements)||digest(proofOf(spoilage,spoilageFields))!==digest(proof.spoilage))throw reconcile();
 }catch{throw reconcile();}
 return {record,reused:true};
}

async function checkReference(s,point,reference) {
 if(!reference)return;
 const [customer,mainLocations]=await Promise.all([s.Customer.get(point.customer_id),point.location_id?[]:readRecords(s.CustomerLocation,{customer_id:point.customer_id,$or:[{field_main_address:true},{customer_reporting_point:true}]})]);
 const scope=[{customer_id:point.customer_id}],mainIds=new Set([point.customer_id,...mainLocations.map(row=>row.id)]);
 if(!point.location_id&&customer?.parent_id)scope.push({customer_id:customer.parent_id,location_id:customer.id});
 const existing=await readRecords(s.SpoilageRecord,{$or:scope,record_type:{$in:[receiptType,'field_expired_return','field_expired_request']}});
 const samePoint=row=>row.point_key?row.point_key===point.key:row.customer_id===point.customer_id?(row.location_id||'')===(point.location_id||'')||!point.location_id&&mainIds.has(row.location_id):!!customer?.parent_id&&row.customer_id===customer.parent_id&&row.location_id===customer.id;
 if(existing.some(row=>samePoint(row)&&!['rejected','cancelled','void'].includes(row.status)&&textKey(row.receipt_reference)===textKey(reference)))throw fail('This receipt reference is already recorded for this sales point. Check the existing return or exchange.',409);
}

// Use only the accountant's observed counts; the BOM limits the number
// recoverable per sold item. It does not create receipts for missing packages.
function recoveredPackages(row,product,accountById,treasury) {
 if(!row.recovered.length)return [];
 if(product.packagingIssue)throw fail('Review the packaging configuration for '+product.name+' before receiving reusable items.');
 return row.recovered.map(input=>{
  const matches=product.packaging.filter(item=>item.product_id===input.product_id);
  const pkg=matches[0];
  if(matches.length!==1||!Number.isFinite(Number(pkg.per_unit))||Number(pkg.per_unit)<=0||input.quantity>row.quantity*Number(pkg.per_unit))throw fail('Recovered packaging must match the product and cannot exceed the number of packages returned.');
  const unitCost=Number(pkg.unit_cost),valueCents=Math.round(unitCost*input.quantity*100);
  if(!Number.isFinite(unitCost)||unitCost<=0||!Number.isSafeInteger(valueCents)||valueCents<=0||valueCents>1e14)throw fail('Configure a supported unit cost for the recovered packaging before posting.');
  if(!postingAccount(accountById.get(pkg.inventory_account_id),treasury,'packaging_inventory'))throw fail('Configure the packaging inventory account before posting this recovery.');
  return {product_id:pkg.product_id,product_name:pkg.product_name,unit:pkg.unit,quantity:input.quantity,unit_cost:unitCost,value:valueCents/100,inventory_account_id:pkg.inventory_account_id};
 });
}

export async function recordOutletExpiryReceipt(client,user,body) {
 const {employee}=await requireAccountantStock(client,user),svc=client.asServiceRole,s=svc.entities;
 const request=input(body),id='OER-'+digest([user.id,request.requestKey]);
 const event=await s.AuditLog.get(id);
 // Replaying an older receipt uses its original request shape. A retry must
 // never retroactively promise replacements for a historical collection.
 if(event?.outlet_expiry_proof?.record?.policy!==legacyPolicy){
  for(const line of request.lines)line.replacement_due_quantity??=line.quantity;
 }
 const fingerprint=digest(request);
 if(event)return verifyReceipt(s,event,user.id,fingerprint);
 const date=request.date||businessDate();
 if(date>businessDate())throw fail('The outlet collection date cannot be in the future.');
 const key=request.locationId?'location:'+request.locationId:'customer:'+request.customerId;
 const [selection,accounts,treasury,existingJournal,existingMovements,existingSpoilage]=await Promise.all([
  loadOutletExpirySelection(s,key,date),readRecords(s.Account),readRecords(s.TreasuryAccount),
  readRecords(s.JournalEntry,{source_document_type:documentType,source_document_id:id}),
  readRecords(s.StockMovement,{document_type:documentType,document_id:id}),readRecords(s.SpoilageRecord,{outlet_expiry_receipt_id:id}),
 ]);
 if(existingJournal.length||existingMovements.length||existingSpoilage.length)throw reconcile();
 const {point}=selection;
 if(!point||point.key!==key||point.customer_id!==request.customerId||(point.location_id||'')!==request.locationId)throw fail('Choose a valid sales point for this customer.');
 await checkReference(s,point,request.reference);
 const warehouse=request.usableConfirmed?(selection.locations.find(row=>row.id===request.warehouseId)||(!request.warehouseId&&selection.locations.length===1?selection.locations[0]:null)):null;
 if(request.usableConfirmed&&!warehouse)throw fail('Choose an active packaging store for the recovered items.');
 const products=new Map(selection.products.map(row=>[row.id,row])),accountById=new Map(accounts.map(row=>[row.id,row]));
 const lines=request.lines.map(row=>{
  const p=products.get(row.product_id);
  if(!p||!Number.isFinite(Number(p.available_quantity))||row.quantity>Number(p.available_quantity))throw fail(p?.cost_issue||'The return exceeds the available finished goods recorded for this sales point.');
  return {product_id:p.id,product_name:p.name,unit:p.unit,quantity:row.quantity,replacement_due_quantity:row.replacement_due_quantity,recovered:recoveredPackages(row,p,accountById,treasury)};
 });
 // Finished goods were released on the original sale or exchange. Move that
 // carrying value from the account charged at issue; only new packaging enters stock.
 const costs=await allocateOutletExpiryCosts(s,point,date,lines,selection.costs);
 const saleCredits=new Map(),replacementCredits=new Map(),debits=new Map();let original=0,recovery=0;
 for(const line of lines){
  const allocated=costs.get(line.product_id);
  if(!Array.isArray(allocated)||!allocated.length)throw fail('Reconcile the original posted sale cost before recording this return.');
  let qty=0,cost=0,packaging=0;
  for(const layer of allocated){
   const replacement=layer.source_type==='SpoilageRecord' && layer.basis_kind==='replacement';
   const account=accountById.get(replacement?layer.basis_account_id:layer.cogs_account_id);
   const postingRule=replacement && account?.account_type!=='cogs'?'customer_replacement_expense':'direct_material_cogs';
   if(!layer.source_id||!layer.journal_id||(!replacement&&!['SalesOrder','FieldSale'].includes(layer.source_type))||!Number.isFinite(Number(layer.quantity))||Number(layer.quantity)<=0||!postingAccount(account,treasury,postingRule))throw fail('Reconcile the original delivery journal and stock issue before collecting this return.');
   const cents=journalCents(layer.value);qty+=Number(layer.quantity);cost=sum(cost,cents);increment(replacement?replacementCredits:saleCredits,account.id,cents);
  }
  if(Math.abs(qty-line.quantity)>0.000001||cost<=0)throw fail('Reconcile the original posted sale cost before recording this return.');
  for(const pkg of line.recovered){const cents=journalCents(pkg.value);packaging=sum(packaging,cents);increment(debits,pkg.inventory_account_id,cents);}
  if(packaging>cost)throw fail('The recovered packaging value exceeds the original cost of its returned product. Review packaging costs before posting.');
  Object.assign(line,{cost_allocations:allocated,original_cost:cost/100,recovered_value:packaging/100,expired_loss:(cost-packaging)/100});
  original=sum(original,cost);recovery=sum(recovery,packaging);
 }
 const periods=await readRecords(s.AccountingPeriod,{start_date:{$lte:date},end_date:{$gte:date}});
 if(periods.some(period=>['closed','locked'].includes(period.status)))throw fail('The accounting period for this collection is closed or locked.');
 const lossAccount=await expiredLossAccount(s,accounts,treasury,user.id),loss=original-recovery;
 const journalLines=[
  ...(loss?[{account_id:lossAccount.id,debit:loss/100,credit:0,description:'Expired Loss: original cost less usable packaging'}]:[]),
  ...[...debits].map(([account_id,value])=>({account_id,debit:value/100,credit:0,description:'Usable packaging recovered at the sales point'})),
  ...[...saleCredits].map(([account_id,value])=>({account_id,credit:value/100,debit:0,description:'Reclassification of original cost of goods sold'})),
  ...[...replacementCredits].map(([account_id,value])=>({account_id,credit:value/100,debit:0,description:'Reclassification of original replacement cost'})),
 ];
 const reference=request.reference||id.slice(0,16).toUpperCase();
 const {journal,reused}=await postJournal(svc,{entryDate:date,description:('Expired products collected: '+point.name+' / '+reference).slice(0,900),sourceModule,sourceDocumentType:documentType,sourceDocumentId:id,lines:journalLines,userId:user.id});
 if(reused)throw reconcile();
 const recordedAt=new Date().toISOString(),moves=[],spoilage=[];
 const locationId=point.location_id||'',locationName=point.name,customerName=point.customer_name||point.name;
 const record={id,policy,date,reference,point_key:key,customer_id:point.customer_id,customer_name:customerName,location_id:locationId,location_name:locationName,warehouse_id:warehouse?.id||'',warehouse_name:warehouse?.name||'',usable_confirmed:request.usableConfirmed,recorded_by:user.id,recorded_by_name:employee?.full_name||user.full_name||'',employee_id:employee?.id||'',recorded_at:recordedAt,loss_account_id:lossAccount.id,original_cost:original/100,recovered_value:recovery/100,expired_loss:loss/100,journal_id:journal.id,journal_number:journal.journal_number,lines};
 for(const [index,line] of lines.entries()){
  const receipt=await s.SpoilageRecord.create({
   ...structuredClone(line),record_type:receiptType,record_number:reference,reported_date:date,status:'written_off',reason:'expired',point_key:key,
   customer_id:point.customer_id,customer_name:customerName,location_id:locationId,location_name:locationName,
   receipt_reference:request.reference,outlet_expiry_reference_key:textKey(request.reference),outlet_expiry_receipt_id:id,recorded_by:user.id,return_received_by:user.id,return_received_at:recordedAt,unit_cost:line.original_cost/line.quantity,total_value:line.original_cost,loss_account_id:lossAccount.id,journal_id:journal.id,journal_number:journal.journal_number,
  });
  spoilage.push(receipt);line.spoilage_id=receipt.id;
  for(const [i,pkg] of line.recovered.entries()){
   const lot='OER-'+id.slice(4,24).toUpperCase()+'-'+(index+1)+'-'+(i+1);
   const common={product_id:pkg.product_id,product_name:pkg.product_name,unit:pkg.unit,quantity:pkg.quantity,total_value:pkg.value,unit_cost:Math.round(pkg.value/pkg.quantity*100)/100,lot_number:lot,qc_status:'approved',outlet_expiry_receipt_id:id,outlet_expiry_spoilage_id:receipt.id};
   const balance=await s.StockBalance.create({...common,inventory_recovery_account_id:pkg.inventory_account_id,warehouse_id:warehouse.id,warehouse_name:warehouse.name,expiry_date:''});
   const move=await s.StockMovement.create({...common,status:'approved',source_module:sourceModule,document_type:documentType,document_id:id,movement_type:'packaging_recovery_receipt',movement_date:date,destination_warehouse_id:warehouse.id,inventory_account_id:pkg.inventory_account_id,reason:'Usable packaging recovered from '+point.name,recorded_by:user.id,journal_id:journal.id,journal_number:journal.journal_number});
   moves.push(move);pkg.stock_balance_id=balance.id;pkg.movement_id=move.id;pkg.lot_number=lot;
  }
 }
 const proof={record,movements:proofOf(moves,movementFields),spoilage:proofOf(spoilage,spoilageFields),journal_payload:journal.posting_payload};
 await s.AuditLog.create({id,action:'record_outlet_expiry_receipt',module:sourceModule,entity_type:documentType,entity_id:id,user_id:user.id,user_name:record.recorded_by_name,audit_source:'server_verified',description:reference+' / '+point.name+' / Expired Loss '+(loss/100)+' XAF',outlet_expiry_date:date,outlet_expiry_fingerprint:fingerprint,outlet_expiry_checksum:digest(proof),outlet_expiry_proof:proof});
 return {record,reused:false};
}

export async function verifyOutletExpiryEvent(stores,event,evidence) {
 const {record}=await verifyReceipt(stores,event,event.user_id,event.outlet_expiry_fingerprint,evidence);
 return record;
}
