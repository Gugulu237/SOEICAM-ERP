import {fixtureSaleSlip} from './helpers/sale-slip.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {fixture,functionRoute,request,date} from './helpers/cashier.mjs';
import {invoiceAction} from '../src/server/domain/sales-invoices.js';
import {saleReversalAction} from '../src/server/domain/sale-reversals.js';
import {approveReceipt} from '../src/server/domain/customer-receipts.js';
import {postJournal,stockIssue} from '../src/server/domain/field-ops.js';
import {invoiceDefaults} from '../src/lib/invoice-documents.js';
import {companySalesRegister} from '../src/lib/company-sales.js';
import {commercialReport} from '../src/server/domain/commercial-rules.js';
import {dailySupplySummary} from '../src/lib/commercial-daily.js';
import {commercialSnapshot} from '../src/lib/employee-dashboard.js';
import {companySalesAction} from '../src/server/domain/company-sales.js';
import {previewAccountConsolidation,postAccountConsolidation} from '../src/server/domain/account-consolidation.js';
import {FEATURE_AUTHORITY} from '../src/server/domain/roles.js';
import {journalPayload} from '../src/server/domain/journal-validation.js';
import {verifiedCommissionSales} from '../src/server/domain/customer-commission-report.js';

const gm={id:'gm',role:'admin',full_name:'GM'};
const retainedCostPolicy='unreturned-goods-operating-expense-v1';
async function setup(db,{cash=false,zeroCost=false}={}){
 const f=await fixture(db),s=f.entities;f.client.auth.me=async()=>gm;
 for(const entity of Object.values(s)){
  const filter=entity.filter;
  entity.filter=async(q,options,limit,skip)=>{if(!options||typeof options!=='object')return filter(q,options,limit,skip);return {items:await filter(q,options.sort,options.limit,Number(options.cursor||options.skip||0)),has_more:false};};
  entity.updateMany=async(q,v)=>{for(const row of await filter(q))await entity.update(row.id,v.$set||v);};
 }
 await s.CompanySettings.update('settings',{company_name:'SOEICAM',next_invoice_number:1});
 await s.StockBalance.update('stock',{warehouse_id:'factory',...(zeroCost?{unit_cost:0,total_value:0}:{})});
 const order=await s.SalesOrder.create({order_number:'SO-1',customer_id:'customer-a',customer_name:'Customer A',warehouse_id:'factory',order_date:date,payment_type:cash?'cash':'credit',status:'draft',subtotal:1000,tax_total:0,total:1000,sales_supply_recorded_by:'seller-user'});
 await s.SalesOrderLine.create({order_id:order.id,product_id:'product-a',product_name:'YOLA',quantity:2,unit:'ea',unit_price:500,tax_rate:0,tax_amount:0,total:1000});
 const document=await invoiceAction(f.client,gm,{action:'createSalesInvoice',sourceType:'order',sourceId:order.id,receiptFileUris:fixtureSaleSlip(gm.id),invoiceDate:date,dueDate:date,options:invoiceDefaults({business_name:'Customer A'})});
 const input={invoiceId:document.invoice.id};
 return {...f,s,order,document,input,preview:()=>saleReversalAction(f.client,gm,{action:'previewSaleReversal',...input}),reverse:async(patch={})=>saleReversalAction(f.client,gm,{action:'reverseSale',...input,reviewToken:(await saleReversalAction(f.client,gm,{action:'previewSaleReversal',...input})).reviewToken,reason:'Incorrect sale during audit',stockDisposition:'retain_stock',confirmed:true,...(!patch.stockDisposition||patch.stockDisposition==='retain_stock'?{costTreatmentPolicy:retainedCostPolicy}:{}),...patch})};
}
async function receipt(f,amount){const inv=await f.s.Invoice.get(f.document.invoice.id);const payment=await f.s.Payment.create({payment_number:'RCP-1',payment_type:'customer_payment',party_id:'customer-a',party_name:'Customer A',payment_date:date,amount,status:'pending_approval',cashier_confirmed_by:gm.id,treasury_account_id:'till',allocated_to_invoices:inv.id,invoice_numbers:inv.invoice_number,receipt_allocations:[{invoice_id:inv.id,amount}],receipt_posting_token:''});await approveReceipt(f.client.asServiceRole,payment,gm,{topAdmin:true});return payment;}

async function legacyCashAsCredit(f){
 const {s}=f,invoice=await s.Invoice.get(f.input.invoiceId),original=await s.JournalEntry.get(invoice.journal_id);
 const [originalDebit]=await s.JournalLine.filter({journal_id:original.id,account_id:'receivable'});
 await s.JournalLine.update(originalDebit.id,{account_id:'clearing',account_number:'1050'});
 await s.Account.update('receivable',{balance:0});await s.Account.update('clearing',{balance:invoice.total});
 const originalLines=await s.JournalLine.filter({journal_id:original.id});
 await s.JournalEntry.update(original.id,{posting_payload:journalPayload({entryDate:date,description:original.description,sourceModule:'sales',sourceDocumentType:'Invoice',lines:originalLines})});
 const {journal}=await postJournal(f.client.asServiceRole,{entryDate:date,description:'Recognize the unpaid sale as customer receivable',sourceModule:'sales',sourceDocumentType:'InvoicePaymentTypeCorrection',sourceDocumentId:invoice.id,userId:gm.id,lines:[
  {account_id:'receivable',party_type:'customer',party_id:invoice.customer_id,debit:invoice.total},
  {account_id:'clearing',party_type:'customer',party_id:invoice.customer_id,credit:invoice.total},
 ]});
 const marker={version:1,journal_id:journal.id,journal_number:journal.journal_number,date,original_journal_id:original.id,
  original_payment_type:'cash',payment_type:'credit',amount:invoice.total,clearing_account_id:'clearing',receivable_account_id:'receivable',recorded_at:journal.posted_at};
 const apply=()=>Promise.all([s.Invoice.update(invoice.id,{invoice_payment_type_correction:marker}),s.SalesOrder.update(f.order.id,{invoice_payment_type_correction:marker})]);
 await apply();
 return {invoice,original,journal,marker,apply};
}

test('unpaid sale reversal cancels the debt and reclassifies unreturned-goods cost without restoring inventory',async()=>{
 const f=await setup(),beforeAccounts=await f.s.Account.list(),beforeRules=await f.s.PostingRule.list(),inventoryBefore=await f.s.Account.get('inventory'),original=await f.s.JournalEntry.get((await f.s.Invoice.get(f.input.invoiceId)).journal_id),originalLines=await f.s.JournalLine.filter({journal_id:original.id}),stockBefore=await f.s.StockBalance.list(),movementsBefore=await f.s.StockMovement.list(),p=await f.preview();assert.equal(p.unpaid_cancelled,1000);assert.equal(p.customer_credit,0);
 assert.deepEqual(await f.s.Account.list(),beforeAccounts);assert.deepEqual(await f.s.PostingRule.list(),beforeRules);assert.equal(p.retained_cost_review.amount,400);assert.equal(p.retained_cost_review.policy,retainedCostPolicy);assert.equal(p.retained_cost_review.expense_account.account_number,'UNRETURNED-GOODS');assert.equal(p.retained_cost_review.will_create_account,true);
 const result=await f.reverse();assert.equal(result.reversal.total,1000);
 assert.equal((await f.s.Customer.get('customer-a')).balance,0);assert.equal((await f.s.Invoice.get(f.input.invoiceId)).status,'credited');
 assert.deepEqual(await f.s.StockBalance.list(),stockBefore);assert.deepEqual(await f.s.StockMovement.list(),movementsBefore);assert.equal((await f.s.Account.get('cogs')).balance,0);assert.equal((await f.s.Account.get('revenue')).balance,0);assert.deepEqual(await f.s.Account.get('inventory'),inventoryBefore);
 const expense=(await f.s.Account.filter({account_number:'UNRETURNED-GOODS'}))[0];assert.equal(expense.balance,400);assert.equal(expense.account_type,'expense');assert.equal(result.reversal.retained_cost_expense.expense_account_id,expense.id);assert.equal(result.reversal.retained_cost_expense.amount,400);assert.deepEqual(await f.s.JournalLine.filter({journal_id:original.id}),originalLines);assert.equal((await f.s.JournalEntry.get(original.id)).posting_payload,original.posting_payload);
 const expenseLines=await f.s.JournalLine.filter({journal_id:result.reversal.journal_id});assert.equal(expenseLines.find(l=>l.account_id===expense.id).debit,400);assert.equal(expenseLines.find(l=>l.account_id==='cogs').credit,400);assert.ok(expenseLines.every(l=>l.account_id!=='inventory'));
 assert.equal((await f.s.JournalEntry.list()).length,2);assert.ok((await f.s.JournalEntry.get(f.document.invoice.journal_id|| (await f.s.Invoice.get(f.input.invoiceId)).journal_id)).reversed_by_journal);
 const data=await invoiceAction(f.client,gm,{action:'invoiceDetail',invoiceId:f.input.invoiceId});assert.equal(data.invoice.sale_reversal.total,1000);
 const again=await invoiceAction(f.client,gm,{action:'createSalesInvoice',sourceType:'order',sourceId:f.order.id,invoiceDate:date,dueDate:date,options:invoiceDefaults({business_name:'Customer A'})});assert.equal(again.invoice.status,'credited');assert.equal((await f.s.Invoice.list()).length,1);
});

test('returned goods restore exact carrying value in quarantine and retries cannot duplicate credit, stock or journals',async()=>{
 const f=await setup(),p=await f.preview(),body={action:'reverseSale',...f.input,reviewToken:p.reviewToken,reason:'Customer returned all goods',stockDisposition:'return_stock',warehouseId:'factory',confirmed:true};
 const first=await saleReversalAction(f.client,gm,body),again=await saleReversalAction(f.client,gm,body);assert.equal(again.reused,true);assert.equal(again.reversal.journal_id,first.reversal.journal_id);
 const restored=(await f.s.StockBalance.list()).filter(s=>s.stock_origin==='sale_reversal');assert.equal(restored.length,1);assert.equal(restored[0].quantity,2);assert.equal(restored[0].total_value,400);assert.equal(restored[0].qc_status,'pending');assert.equal(restored[0].lot_number,'LOT');
 assert.equal((await f.s.StockBalance.get('stock')).quantity,8);assert.equal((await f.s.Account.get('cogs')).balance,0);assert.equal((await f.s.StockMovement.list()).length,2);
 await assert.rejects(saleReversalAction(f.client,gm,{...body,reason:'Changed reason'}),/different details/);
});

test('reversing a reclassified and VAT-corrected invoice cancels its effective receivable, revenue and VAT while preserving the posted documents',async()=>{
 const f=await setup(),{s}=f,{invoice,original,journal:paymentTypeJournal}=await legacyCashAsCredit(f);
 const [invoiceLine]=await s.InvoiceLine.filter({invoice_id:invoice.id}),revenueLine=(await s.JournalLine.filter({journal_id:original.id,account_id:'revenue'}))[0];
 const {subtotal,tax_total:tax,total}=invoice;

 // Restore the fixture to a legacy invoice whose item was sold without a VAT split.
 await s.JournalLine.deleteMany({journal_id:original.id,account_id:'tax'});
 await s.JournalLine.update(revenueLine.id,{credit:total});
 await s.Account.update('revenue',{balance:total});await s.Account.update('tax',{balance:0});
 await s.Invoice.update(invoice.id,{subtotal:total,tax_total:0,price_includes_vat:false});
 await s.InvoiceLine.update(invoiceLine.id,{tax_amount:0,tax_rate:0,price_includes_vat:false});
 const oldLines=await s.JournalLine.filter({journal_id:original.id});
 await s.JournalEntry.update(original.id,{posting_payload:journalPayload({entryDate:date,description:original.description,sourceModule:'sales',sourceDocumentType:'Invoice',lines:oldLines})});

 const stale=await f.preview();
 const {journal:vat}=await postJournal(f.client.asServiceRole,{entryDate:date,description:'VAT correction for '+invoice.invoice_number,sourceModule:'sales',sourceDocumentType:'InvoiceVatCorrection',sourceDocumentId:invoice.id,userId:gm.id,lines:[{account_id:'revenue',debit:tax},{account_id:'tax',credit:tax}]});
 await assert.rejects(f.preview(),/Reconcile the posted invoice VAT correction/);
 const marker={version:1,journal_id:vat.id,journal_number:vat.journal_number,date,original_journal_id:original.id,subtotal,tax_total:tax,lines:[{id:invoiceLine.id,tax_amount:tax}],original_subtotal:total,original_tax_total:0,tax_account_id:'tax'};
 await s.Invoice.update(invoice.id,{invoice_vat_correction:marker});
 const vatLines=await s.JournalLine.filter({journal_id:vat.id});
 await assert.rejects(f.reverse({reviewToken:stale.reviewToken}),/sale or customer balance changed/);

 const {reversal}=await f.reverse();
 assert.equal(reversal.vat_correction_journal_id,vat.id);
 assert.equal(reversal.payment_type_correction_journal_id,paymentTypeJournal.id);
 const reversalLines=await s.JournalLine.filter({journal_id:reversal.journal_id});
 assert.equal(reversalLines.find(line=>line.account_id==='revenue').debit,subtotal);
 assert.equal(reversalLines.find(line=>line.account_id==='tax').debit,tax);
 assert.equal(reversalLines.find(line=>line.account_id==='receivable').credit,total);
 assert.equal(reversalLines.some(line=>line.account_id==='clearing'),false);
 assert.equal((await s.Account.get('revenue')).balance,0);assert.equal((await s.Account.get('tax')).balance,0);assert.equal((await s.Customer.get('customer-a')).balance,0);
 assert.deepEqual(await s.JournalLine.filter({journal_id:original.id}),oldLines);
 assert.deepEqual(await s.JournalLine.filter({journal_id:vat.id}),vatLines);
 assert.deepEqual(await s.JournalEntry.get(vat.id),vat);
 assert.deepEqual(await s.JournalEntry.get(paymentTypeJournal.id),paymentTypeJournal);
 assert.equal((await s.Invoice.get(invoice.id)).subtotal,total);

 const report={invoices:await s.Invoice.list(),journals:await s.JournalEntry.list(),journalLines:await s.JournalLine.list(),accounts:await s.Account.list(),from:date,to:date};
 const verified=verifiedCommissionSales(report);
 assert.equal(verified.unverified_sales,0);
 assert.deepEqual(verified.sales.map(sale=>sale.net),[total,-total]);
 const missingCorrection=verifiedCommissionSales({...report,journals:report.journals.filter(journal=>journal.id!==vat.id)});
 assert.equal(missingCorrection.unverified_sales,1);
 assert.deepEqual(missingCorrection.sales,[]);
});

test('a reclassified sale reverses against the receivable after a real partial receipt and blocks inconsistent reclassification evidence',async()=>{
 const f=await setup(),{s}=f,{invoice,journal,marker,apply}=await legacyCashAsCredit(f);
 const correctionLines=await s.JournalLine.filter({journal_id:journal.id}),credit=correctionLines.find(line=>line.account_id==='clearing');
 const assertBlocked=()=>assert.rejects(f.preview(),/Reconcile the posted invoice payment type correction/);
 await s.Invoice.update(invoice.id,{invoice_payment_type_correction:null});
 await assertBlocked();
 await apply();
 await s.SalesOrder.update(f.order.id,{invoice_payment_type_correction:{...marker,amount:999}});
 await assertBlocked();
 await apply();
 await s.JournalLine.update(credit.id,{party_id:'other'});
 await assertBlocked();
 await s.JournalLine.update(credit.id,{party_id:invoice.customer_id});
 const duplicate=await s.JournalEntry.create({...journal,id:undefined,journal_number:'JV-duplicate'});
 await assertBlocked();
 await s.JournalEntry.deleteMany({id:duplicate.id});

 assert.equal((await f.preview()).unpaid_cancelled,1000);
 const payment=await receipt(f,400),savedPayment=await s.Payment.get(payment.id),beforeTreasury=await s.TreasuryTransaction.list();
 const {reversal}=await f.reverse();
 assert.equal(reversal.payment_type_correction_journal_id,journal.id);
 assert.equal(reversal.unpaid_cancelled,600);
 assert.equal(reversal.customer_credit,400);
 assert.equal((await s.Account.get('receivable')).balance,-400);
 assert.equal((await s.Customer.get(invoice.customer_id)).balance,-400);
 assert.equal((await s.Account.get('clearing')).balance,0);
 assert.deepEqual(await s.Payment.get(payment.id),savedPayment);
 assert.deepEqual(await s.TreasuryTransaction.list(),beforeTreasury);
 assert.deepEqual(await s.JournalLine.filter({journal_id:journal.id}),correctionLines);
});

test('unreturned-goods classification requires the current reviewed policy and a stable expense mapping before any write',async()=>{
 const f=await setup(),p=await f.preview(),body={action:'reverseSale',...f.input,reviewToken:p.reviewToken,reason:'Cancel unreturned sale',stockDisposition:'retain_stock',confirmed:true};
 const names=['Account','PostingRule','JournalEntry','JournalLine','StockBalance','StockMovement','Customer','Invoice','SalesOrder','AuditLog'];
 const snapshot=async()=>Object.fromEntries(await Promise.all(names.map(async name=>[name,await f.s[name].list()]))),before=await snapshot();
 for(const policy of [undefined,'old-costs-unchanged'])await assert.rejects(saleReversalAction(f.client,gm,{...body,...(policy===undefined?{}:{costTreatmentPolicy:policy})}),/Review and confirm the operating expense/);
 assert.deepEqual(await snapshot(),before);
 const expense=await f.s.Account.create({account_number:'6799',name:'Unreturned goods expense',account_type:'expense',normal_balance:'debit',currency:'XAF',is_active:true,is_posting:true,balance:0});
 const rule=await f.s.PostingRule.create({rule_key:'unreturned_goods_expense',account_id:expense.id,is_active:true});
 await assert.rejects(saleReversalAction(f.client,gm,{...body,costTreatmentPolicy:retainedCostPolicy}),/changed/);
 const mapped=await f.preview();assert.equal(mapped.retained_cost_review.expense_account.id,expense.id);assert.equal(mapped.retained_cost_review.will_create_account,false);
 await f.s.Account.update(expense.id,{name:'Edited expense account'});await assert.rejects(saleReversalAction(f.client,gm,{...body,reviewToken:mapped.reviewToken,costTreatmentPolicy:retainedCostPolicy}),/changed/);
 const ready=await f.preview(),request={...body,reviewToken:ready.reviewToken,costTreatmentPolicy:retainedCostPolicy},posted=await saleReversalAction(f.client,gm,request);assert.equal(posted.reversal.retained_cost_expense.expense_account_id,expense.id);assert.equal((await f.s.Account.get(expense.id)).balance,400);
 const after=await snapshot();assert.equal((await saleReversalAction(f.client,gm,request)).reused,true);assert.deepEqual(await snapshot(),after);
 await assert.rejects(saleReversalAction(f.client,gm,{...request,costTreatmentPolicy:undefined}),/different details/);assert.equal((await f.s.PostingRule.get(rule.id)).account_id,expense.id);
});

test('an invalid unreturned expense mapping disables only that outcome and cannot block a real stock return',async()=>{
 const f=await setup();await f.s.PostingRule.create({rule_key:'unreturned_goods_expense',account_id:'cogs',is_active:true});
 const beforeAccounts=await f.s.Account.list(),beforeRules=await f.s.PostingRule.list(),p=await f.preview();assert.equal(p.can_restore_stock,true);assert.equal(p.retained_cost_review.available,false);assert.match(p.retained_cost_review.error,/expense account mapped/);assert.deepEqual(await f.s.Account.list(),beforeAccounts);assert.deepEqual(await f.s.PostingRule.list(),beforeRules);
 await assert.rejects(f.reverse(),/expense account mapped/);
 const result=await f.reverse({stockDisposition:'return_stock',warehouseId:'factory'});assert.equal(result.reversal.retained_cost_expense,undefined);assert.equal((await f.s.Account.get('cogs')).balance,0);assert.equal((await f.s.StockBalance.filter({stock_origin:'sale_reversal'}))[0].total_value,400);assert.equal((await f.s.Account.list()).length,beforeAccounts.length);assert.deepEqual(await f.s.PostingRule.list(),beforeRules);
});

test('a zero carrying-cost cancellation does not provision an expense or require a cost-policy acknowledgment',async()=>{
 const f=await setup(undefined,{zeroCost:true}),p=await f.preview(),accountCount=(await f.s.Account.list()).length,rules=await f.s.PostingRule.list();
 assert.equal(p.retained_cost_review.amount,0);assert.equal(p.retained_cost_review.available,true);assert.equal(p.retained_cost_review.expense_account,null);
 const result=await f.reverse({costTreatmentPolicy:undefined});assert.equal(result.reversal.retained_cost_expense,undefined);assert.equal((await f.s.Account.list()).length,accountCount);assert.deepEqual(await f.s.PostingRule.list(),rules);assert.equal((await f.s.StockBalance.get('stock')).quantity,8);
});

test('a cancelled sale with unreturned goods credits the canonical COGS account after consolidation',async()=>{
 const f=await setup(),s=f.s;s.FixedAsset={filter:async()=>[]};
 const create=s.AuditLog.create;s.AuditLog.create=async row=>{if(!row.id)return create(row);f.rows.AuditLog.push(structuredClone(row));return row;};
 await s.Account.update('cogs',{account_number:'7000'});
 const target=await s.Account.create({account_number:'5100',name:'Cost of Goods Sold',account_type:'cogs',normal_balance:'debit',currency:'XAF',is_active:true,is_posting:true,balance:0,is_system:true}),body={sourceAccountId:'cogs',targetAccountId:target.id,date,reference:'Consolidate historical COGS'},context={user:gm,role:'admin'},preview=await previewAccountConsolidation(s,context,body);
 await postAccountConsolidation(s,context,{...body,token:preview.token,requestKey:crypto.randomUUID(),confirmed:true});
 const originalLines=await s.JournalLine.filter({journal_id:(await s.Invoice.get(f.input.invoiceId)).journal_id}),stock=await s.StockBalance.list(),result=await f.reverse(),posted=await s.JournalLine.filter({journal_id:result.reversal.journal_id});
 assert.equal(posted.find(line=>line.account_id===target.id).credit,400);assert.ok(posted.every(line=>line.account_id!=='cogs'&&line.account_id!=='inventory'));assert.equal((await s.Account.get('cogs')).balance,0);assert.equal((await s.Account.get(target.id)).balance,0);assert.equal((await s.Account.get(result.reversal.retained_cost_expense.expense_account_id)).balance,400);assert.deepEqual(await s.StockBalance.list(),stock);assert.deepEqual(await s.JournalLine.filter({journal_id:(await s.Invoice.get(f.input.invoiceId)).journal_id}),originalLines);
});

test('a historical sale can return stock after COGS consolidation without changing its original cost lines or payload',async()=>{
 const f=await setup(),s=f.s;s.FixedAsset={filter:async()=>[]};
 const create=s.AuditLog.create;s.AuditLog.create=async row=>{if(!row.id)return create(row);f.rows.AuditLog.push(structuredClone(row));return row;};
 await s.Account.update('cogs',{account_number:'7000'});
 const target=await s.Account.create({account_number:'5100',name:'Direct Material Cost of Goods Sold',account_type:'cogs',normal_balance:'debit',currency:'XAF',is_active:true,is_posting:true,balance:0,is_system:true});
 const original=await s.JournalEntry.get((await s.Invoice.get(f.input.invoiceId)).journal_id),lines=await s.JournalLine.filter({journal_id:original.id}),stale=await f.preview(),body={sourceAccountId:'cogs',targetAccountId:target.id,date,reference:'Consolidate duplicate sale costs'},context={user:gm,role:'admin'},preview=await previewAccountConsolidation(s,context,body);
 await postAccountConsolidation(s,context,{...body,token:preview.token,requestKey:crypto.randomUUID(),confirmed:true});
 await assert.rejects(f.reverse({reviewToken:stale.reviewToken}),/changed/);
 const result=await f.reverse({stockDisposition:'return_stock',warehouseId:'factory'}),reversalLines=await s.JournalLine.filter({journal_id:result.reversal.journal_id});
 assert.equal(reversalLines.find(line=>line.account_id===target.id).credit,400);assert.ok(reversalLines.every(line=>line.account_id!=='cogs'));assert.equal((await s.Account.get('cogs')).balance,0);assert.equal((await s.Account.get(target.id)).balance,0);assert.deepEqual(await s.JournalLine.filter({journal_id:original.id}),lines);assert.equal((await s.JournalEntry.get(original.id)).posting_payload,original.posting_payload);
 const count=(await s.JournalEntry.list()).length;assert.equal((await saleReversalAction(f.client,gm,{action:'reverseSale',...f.input,reason:'Incorrect sale during audit',stockDisposition:'return_stock',warehouseId:'factory',confirmed:true})).reused,true);assert.equal((await s.JournalEntry.list()).length,count);
});

test('partly paid credit sale creates customer credit without refunding cash or editing the original receipt',async()=>{
 const f=await setup(),payment=await receipt(f,400),before=await f.s.Payment.get(payment.id);const p=await f.preview();assert.equal(p.customer_credit,400);assert.equal(p.unpaid_cancelled,600);
 await f.reverse();assert.equal((await f.s.Customer.get('customer-a')).balance,-400);assert.equal((await f.s.Account.get('receivable')).balance,-400);
 assert.equal((await f.s.TreasuryAccount.get('till')).balance,100400);assert.deepEqual(await f.s.Payment.get(payment.id),before);assert.equal((await f.s.PaymentAllocation.list()).length,1);
});

test('direct cash sale reversal creates customer credit while preserving the posted treasury receipt',async()=>{
 const f=await setup(undefined,{cash:true}),movements=await f.s.TreasuryTransaction.list();
 assert.equal((await f.preview()).customer_credit,1000);
 assert.equal((await f.s.Account.get('clearing')).balance,0);await f.reverse();assert.equal((await f.s.Account.get('clearing')).balance,0);assert.equal((await f.s.Account.get('receivable')).balance,-1000);assert.equal((await f.s.Customer.get('customer-a')).balance,-1000);assert.equal((await f.s.TreasuryAccount.get('till')).balance,101000);
 assert.equal((await f.s.Account.get('till-gl')).balance,101000);assert.deepEqual(await f.s.TreasuryTransaction.list(),movements);
});

test('pending receipts, stale review, closed periods, missing stock evidence and another user block unsafe reversals',async()=>{
 const f=await setup(),p=await f.preview();await f.s.Customer.update('customer-a',{balance:1100});
 await assert.rejects(f.reverse({reviewToken:p.reviewToken}),/changed/);
 const pending=await f.s.Payment.create({payment_type:'customer_payment',party_id:'customer-a',status:'pending_approval',receipt_allocations:[{invoice_id:f.input.invoiceId,amount:100}]});await assert.rejects(f.preview(),/pending receipt/);await f.s.Payment.update(pending.id,{status:'rejected'});
 await f.s.AccountingPeriod.update('period',{status:'closed'});await assert.rejects(f.preview(),/closed or locked/);await f.s.AccountingPeriod.update('period',{status:'open'});
 await f.s.StockMovement.deleteMany({document_id:f.order.id});assert.equal((await f.preview()).can_restore_stock,false);await assert.rejects(f.reverse({stockDisposition:'return_stock',warehouseId:'factory'}),/stock issue layers/);
 const actor={id:'other-user',role:'user'};f.client.auth.staff=async()=>({id:'other-employee',user_id:actor.id,role:'employee',status:'active'});await assert.rejects(saleReversalAction(f.client,actor,{action:'previewSaleReversal',...f.input}),/only your own/);
 assert.equal((await f.s.JournalEntry.list()).length,1);
});

test('the sale author can reverse their own sale without selecting a different salesperson or requiring GM impersonation',async()=>{
 const f=await setup(),actor={id:'seller-user',role:'user'};f.client.auth.staff=async()=>({id:'seller',user_id:actor.id,role:'employee',status:'active'});
 const p=await saleReversalAction(f.client,actor,{action:'previewSaleReversal',...f.input});assert.equal(p.retained_cost_review.costs_visible,false);assert.equal(p.retained_cost_review.requires_expense,true);for(const key of ['amount','expense_account','will_create_account'])assert.equal(Object.hasOwn(p.retained_cost_review,key),false);
 const result=await saleReversalAction(f.client,actor,{action:'reverseSale',...f.input,reviewToken:p.reviewToken,reason:'Duplicate entry',stockDisposition:'retain_stock',costTreatmentPolicy:retainedCostPolicy,confirmed:true});assert.equal(result.reversal.reversed_by,actor.id);assert.deepEqual(result.reversal.retained_cost_expense,{policy:retainedCostPolicy});
 assert.deepEqual((await f.s.Invoice.get(f.input.invoiceId)).sale_reversal.retained_cost_expense,{policy:retainedCostPolicy});assert.deepEqual((await f.s.SalesOrder.get(f.order.id)).sale_reversal.retained_cost_expense,{policy:retainedCostPolicy});const privateJournal=await f.s.JournalEntry.get(result.reversal.journal_id);assert.equal(privateJournal.sale_reversal.retained_cost_expense.amount,400);assert.ok(privateJournal.sale_reversal.retained_cost_expense.expense_account_id);
});

test('a sales module override cannot disclose carrying costs or expense mapping errors to the sale author',async()=>{
 const f=await setup(),actor={id:'seller-user',role:'user',[FEATURE_AUTHORITY]:{module:'sales',role:'admin'}};f.client.auth.staff=async()=>({id:'seller',user_id:actor.id,role:'employee',status:'active'});
 let p=await saleReversalAction(f.client,actor,{action:'previewSaleReversal',...f.input});assert.equal(p.retained_cost_review.costs_visible,false);assert.equal(Object.hasOwn(p.retained_cost_review,'amount'),false);assert.equal(Object.hasOwn(p.retained_cost_review,'expense_account'),false);
 await f.s.PostingRule.create({rule_key:'unreturned_goods_expense',account_id:'cogs',is_active:true});p=await saleReversalAction(f.client,actor,{action:'previewSaleReversal',...f.input});assert.equal(p.retained_cost_review.available,false);assert.equal(p.retained_cost_review.error,'The operating expense for unreturned goods needs accounting review.');assert.doesNotMatch(JSON.stringify(p.retained_cost_review),/unreturned_goods_expense|UNRETURNED-GOODS|cogs/);
});

test('reversal reports retain the historical sale and recognize a negative correction on its own date',async()=>{
 const f=await setup(),past=new Date(Date.parse(date+'T12:00:00Z')-86400000).toISOString().slice(0,10);await f.s.Invoice.update(f.input.invoiceId,{invoice_date:past});await f.reverse();
 const invoices=await f.s.Invoice.list();assert.equal(companySalesRegister({invoices,from:past,to:past}).totals.sales,1000);assert.equal(companySalesRegister({invoices,from:date,to:date}).totals.sales,-1000);assert.equal(companySalesRegister({invoices,from:past,to:date}).totals.sales,0);
 const report=await companySalesAction(f.client,gm,{from:date,to:date});assert.equal(report.totals.sales,-1000);assert.equal(report.rows[0].is_reversal,true);
});

test('field sale reversal keeps paid cash custody history, cancels credit and cannot be invoiced again',async()=>{
 const f=await setup(),s=f.s;
 const field=await s.FieldSale.create({sale_number:'FS-1',customer_id:'customer-a',customer_name:'Customer A',commercial_id:'agent',recorded_by:'agent-login',transaction_date:date,status:'approved_posted',payment_type:'cash',subtotal:1000,tax_total:0,total:1000,amount_collected:400,amount_due:600});
 await stockIssue(f.client.asServiceRole,{productId:'product-a',productName:'YOLA',warehouseId:'factory',quantity:2,documentType:'FieldSale',documentId:field.id,movementType:'customer_delivery'});
 await s.FieldSaleLine.create({field_sale_id:field.id,product_id:'product-a',product_name:'YOLA',quantity:2,unit:'ea',unit_price:500,line_total:1000,line_cost:400});
 const {journal}=await postJournal(f.client.asServiceRole,{entryDate:date,sourceModule:'field_sales',sourceDocumentType:'FieldSale',sourceDocumentId:field.id,userId:'agent-login',description:'Field sale',lines:[{account_id:'clearing',debit:400,credit:0},{account_id:'receivable',debit:600,credit:0},{account_id:'revenue',debit:0,credit:1000,description:'Sales revenue'},{account_id:'cogs',debit:400,credit:0,description:'Cost of goods sold'},{account_id:'inventory',debit:0,credit:400,description:'Inventory released'}]});await s.FieldSale.update(field.id,{journal_id:journal.id});await s.Customer.update('customer-a',{balance:1600});
 const input={fieldSaleId:field.id};await assert.rejects(saleReversalAction(f.client,gm,{action:'previewSaleReversal',...input}),/handover/);
 await s.CashCollection.create({field_sale_id:field.id,amount_collected:400,received_amount:400,outstanding_amount:0,status:'received'});
 const preview=await saleReversalAction(f.client,gm,{action:'previewSaleReversal',...input});await saleReversalAction(f.client,gm,{action:'reverseSale',...input,reviewToken:preview.reviewToken,reason:'Duplicate field supply',stockDisposition:'retain_stock',costTreatmentPolicy:retainedCostPolicy,confirmed:true});
 assert.equal((await s.Customer.get('customer-a')).balance,600);assert.equal((await s.FieldSale.get(field.id)).amount_due,0);assert.equal((await s.CashCollection.filter({field_sale_id:field.id})).length,1);
 await assert.rejects(invoiceAction(f.client,gm,{action:'createSalesInvoice',sourceType:'field',sourceId:field.id,invoiceDate:date,dueDate:date,options:invoiceDefaults({business_name:'Customer A'})}),/reversed/);
 const report=companySalesRegister({fieldSales:await s.FieldSale.list(),from:date,to:date});assert.equal(report.totals.sales,0);
});

test('a late reversal failure rolls back stock, ledger, customer credit and documents in the actual API transaction',async()=>{
 const db=new PGlite();try{const f=await setup(db),p=await f.preview(),route=await functionRoute(),before=(await db.query('SELECT * FROM fixture_entity ORDER BY entity,id')).rows;
 const create=f.s.AuditLog.create;f.s.AuditLog.create=async row=>{if(row.action==='reverse_sale')throw Error('Simulated late audit failure');return create(row);};
 globalThis.__cashierClient=f.client;globalThis.__cashierTransaction=async fn=>{await db.exec('BEGIN');try{const result=await fn();await db.exec('COMMIT');return result;}catch(e){await db.exec('ROLLBACK');throw e;}};
 const body={action:'reverseSale',...f.input,reviewToken:p.reviewToken,reason:'Wrong product sale',stockDisposition:'return_stock',warehouseId:'factory',confirmed:true};
 const failed=await route(request(body),{params:Promise.resolve({name:'fieldOps'})});assert.equal(failed.status,400);assert.match((await failed.json()).error,/Simulated/);assert.deepEqual((await db.query('SELECT * FROM fixture_entity ORDER BY entity,id')).rows,before);
 f.s.AuditLog.create=create;const ok=await route(request(body),{params:Promise.resolve({name:'fieldOps'})});assert.equal(ok.status,200,JSON.stringify(await ok.json()));assert.equal((await f.s.StockMovement.list()).length,2);
 }finally{delete globalThis.__cashierClient;delete globalThis.__cashierTransaction;await db.close();}
});

test('a late unreturned-goods reversal failure rolls back new expense setup and journal reclassification before an identical retry',async()=>{
 const db=new PGlite();try{const f=await setup(db),p=await f.preview(),route=await functionRoute(),before=(await db.query('SELECT * FROM fixture_entity ORDER BY entity,id')).rows;
 const create=f.s.AuditLog.create;f.s.AuditLog.create=async row=>{if(row.action==='reverse_sale')throw Error('Simulated unreturned-goods audit failure');return create(row);};
 globalThis.__cashierClient=f.client;globalThis.__cashierTransaction=async fn=>{await db.exec('BEGIN');try{const result=await fn();await db.exec('COMMIT');return result;}catch(e){await db.exec('ROLLBACK');throw e;}};
 const body={action:'reverseSale',...f.input,reviewToken:p.reviewToken,reason:'Cancel sale without receiving goods',stockDisposition:'retain_stock',costTreatmentPolicy:retainedCostPolicy,confirmed:true},call=()=>route(request(body),{params:Promise.resolve({name:'fieldOps'})});
 const failed=await call();assert.equal(failed.status,400);assert.match((await failed.json()).error,/Simulated/);assert.deepEqual((await db.query('SELECT * FROM fixture_entity ORDER BY entity,id')).rows,before);
 f.s.AuditLog.create=create;const ok=await call();assert.equal(ok.status,200);const result=await ok.json();assert.equal((await f.s.Account.get('cogs')).balance,0);assert.equal((await f.s.Account.get(result.reversal.retained_cost_expense.expense_account_id)).balance,400);assert.equal((await f.s.StockBalance.get('stock')).quantity,8);assert.equal((await f.s.StockMovement.list()).length,1);assert.equal((await f.s.PostingRule.filter({rule_key:'unreturned_goods_expense'})).length,1);
 const after=(await db.query('SELECT * FROM fixture_entity ORDER BY entity,id')).rows,retried=await call();assert.equal(retried.status,200);assert.equal((await retried.json()).reused,true);assert.deepEqual((await db.query('SELECT * FROM fixture_entity ORDER BY entity,id')).rows,after);
 }finally{delete globalThis.__cashierClient;delete globalThis.__cashierTransaction;await db.close();}
});

test('Commercial sales, product quantities and commission estimates recognize corrections on the reversal date',()=>{
 const past='2026-10-01',correction='2026-11-05',sale={id:'s',sale_number:'FS',commercial_id:'agent',customer_id:'customer',customer_name:'Customer',status:'approved_posted',transaction_date:past,total:1000,subtotal:1000,amount_collected:0,amount_due:0,payment_type:'credit',sale_reversal:{date:correction,journal_id:'reverse',total:1000}};
 const input={agents:[{id:'agent'}],customers:[{id:'customer'}],sales:[sale],lines:[{field_sale_id:'s',product_id:'p',quantity:2,unit:'ea'}],from:correction,to:correction};
 const report=commercialReport(input);assert.equal(report.agents[0].total,-1000);assert.equal(report.supplies[0].products[0].quantity,-2);assert.equal(report.agents[0].deliveries,0);
 assert.equal(commercialReport({...input,from:past,to:past}).agents[0].total,1000);
 assert.equal(dailySupplySummary([sale],correction).approved,-1000);assert.equal(dailySupplySummary([sale],correction).credit,-1000);
 const dashboard=commercialSnapshot({sales:[sale],customers:[{id:'customer'}],date:correction,monthStart:'2026-11-01'});assert.equal(dashboard.month,-1000);assert.equal(dashboard.commission.eligibleNet,-1000);
});

test('the sales report flags missing reversal journals instead of accepting an unproven negative sale',async()=>{
 const f=await setup(),result=await f.reverse();await f.s.JournalEntry.deleteMany({id:result.reversal.journal_id});const report=await companySalesAction(f.client,gm,{from:date,to:date});assert.equal(report.unverified_documents,1);assert.equal(report.rows.length,0);
});

test('an expiry allocation prevents reversing the same cost or restoring the expired goods to stock',async()=>{
 const f=await setup(),invoice=await f.s.Invoice.get(f.input.invoiceId),preview=await f.preview();
 await f.s.SpoilageRecord.create({record_type:'outlet_expiry_receipt',status:'written_off',product_id:'product-a',receipt_reference:'LOSS-80',cost_allocations:[{source_type:'SalesOrder',source_id:f.order.id,journal_id:invoice.journal_id,quantity:1,value:200}]});
 const before=await f.s.JournalEntry.list();
 await assert.rejects(f.preview(),/Reconcile outlet expiry receipt LOSS-80/);
 await assert.rejects(saleReversalAction(f.client,gm,{action:'reverseSale',...f.input,reviewToken:preview.reviewToken,reason:'Receipt correction',stockDisposition:'return_stock',warehouseId:'factory',confirmed:true}),/Reconcile outlet expiry receipt LOSS-80/);
 assert.deepEqual(await f.s.JournalEntry.list(),before);
});
