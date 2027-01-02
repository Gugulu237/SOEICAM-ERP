import test from 'node:test';
import assert from 'node:assert/strict';
import {cashierAction} from '../src/server/domain/cashier-workspace.js';
import {fixture,date,user} from './helpers/cashier.mjs';

const history = {action:'cashierWorkspace',view:'activityHistory',register:'movements',from:date,to:date};
const movement = {transaction_date:date,treasury_account_id:'till',treasury_account_name:'Till',amount:500};

test('the daily dashboard and dated cash history reconstruct the same source details from each posted cash movement',async()=>{
  const {client,entities:s}=await fixture();
  const journal=await s.JournalEntry.create({journal_number:'JV-008',description:'Payment from outlet',private_notes:'hidden'});
  const customer=await s.Payment.create({payment_type:'customer_payment',payment_number:'PAY-11',party_name:'MAHIMA Jouvence',
    cashier_receipt_reference:'SLIP-1',receipt_allocations:[{invoice_number:'INV-7'},{invoice_number:'INV-8'}],
    invoice_numbers:'INV-7, INV-8',notes:'Cash collected at Jouvence',treasury_account_id:'till',receipt_file_uris:['hidden']});
  const supplier=await s.Payment.create({payment_type:'supplier_payment',payment_number:'PAY-22',party_name:'Odza Landlady',
    reference:'MOMO-9',bill_number:'BILL-12',notes:'Settlement of November rent',treasury_account_id:'till'});
  const receipt=await s.TreasuryTransaction.create({...movement,transaction_number:'RCP-19',transaction_type:'receipt',
    source:'customer_receipt',source_document_number:'PAY-11',source_document_id:customer.id,journal_id:journal.id,
    description:'Customer receipt INV-7, INV-8',reference:'PAY-11'});
  const outgoing=await s.TreasuryTransaction.create({...movement,transaction_number:'TRX-20',transaction_type:'expense',
    source:'supplier_payment',source_document_id:supplier.id,description:'PAY-22: Odza Landlady'});
  const saleInvoice=await s.Invoice.create({invoice_number:'INV-9',customer_name:'Odza outlet',receipt_reference:'SLIP-9'});
  const sale=await s.TreasuryTransaction.create({...movement,source:'cash_sale',source_document_id:saleInvoice.id,
    description:'Box of YOLA sold at Odza',transaction_type:'receipt',transaction_number:'SALE-18'});
  const correction=await s.TreasuryTransaction.create({...movement,source:'sale_correction',transaction_type:'expense',
    reference:'ADJ-9',transaction_number:'REV-18',source_document_number:'INV-9',description:'Corrected cash sale at Odza',journal_id:journal.id});
  const byId=items=>new Map(items.map(row=>[row.id,row]));
  const dated=byId((await cashierAction(client,user,history)).rows);
  const daily=byId((await cashierAction(client,user,{action:'cashierWorkspace',date})).movements);
  assert.deepEqual(dated,daily);
  const cashIn=dated.get(receipt.id);
  assert.deepEqual([cashIn.memo,cashIn.party_name,cashIn.reference,cashIn.source_document_number,cashIn.journal_number],
    ['Cash collected at Jouvence','MAHIMA Jouvence','SLIP-1','PAY-11','JV-008']);
  assert.deepEqual(cashIn.related_document_numbers,['INV-7','INV-8']);
  assert.equal(JSON.stringify(cashIn).includes('hidden'),false);
  const cashOut=dated.get(outgoing.id);
  assert.deepEqual([cashOut.memo,cashOut.reference,cashOut.source_document_number,cashOut.party_name],['Settlement of November rent','MOMO-9','PAY-22','Odza Landlady']);
  assert.deepEqual(cashOut.related_document_numbers,['BILL-12']);
  assert.deepEqual([dated.get(sale.id).memo,dated.get(sale.id).source_document_number,dated.get(sale.id).reference],['Box of YOLA sold at Odza','INV-9','SLIP-9']);
  assert.deepEqual([dated.get(correction.id).memo,dated.get(correction.id).reference,dated.get(correction.id).source_document_number],['Corrected cash sale at Odza','ADJ-9','INV-9']);
  assert.equal((await s.TreasuryTransaction.get(outgoing.id)).description,'PAY-22: Odza Landlady');
  assert.equal((await s.TreasuryAccount.get('till')).balance,100000);
});

test('historical cash activity preserves original text and withholds unrelated and restricted documents',async()=>{
  const {client,entities:s}=await fixture();
  const payment=await s.Payment.create({party_name:'Private bank customer',payment_number:'BANK-VOUCHER',
    payment_type:'customer_payment',notes:'Hidden bank details',treasury_account_id:'bank',payment_method:'bank_transfer'});
  const journal=await s.JournalEntry.create({journal_number:'JV-1',description:'Transfer to Private Bank'});
  const transfer=await s.TreasuryTransaction.create({...movement,transaction_type:'transfer_out',counterparty_account_id:'bank',
    counterparty_account_name:'Private Bank',source:'daily_savings',journal_id:journal.id});
  await s.TreasuryTransaction.create({...movement,treasury_account_id:'bank',transaction_number:'BANK-IN',transaction_type:'transfer_in',journal_id:journal.id});
  const legacy=await s.TreasuryTransaction.create({...movement,transaction_type:'receipt',source:'customer_receipt',source_document_id:payment.id});
  const expense=await s.TreasuryTransaction.create({...movement,transaction_type:'expense',source:'request',
    source_document_id:'expense-request',reference:'HANDWRITTEN-1',description:'Fuel for tomorrow’s deliveries'});
  const oldJournal=await s.JournalEntry.create({journal_number:'JV-96',description:'Replacement of broken thermostat'});
  const old=await s.TreasuryTransaction.create({...movement,transaction_type:'expense',journal_id:oldJournal.id});
  const purchase=await s.Payment.create({payment_type:'supplier_payment',party_name:'Supplier',payment_number:'PAY-PO',
    treasury_account_id:'till',notes:'Payment for culture delivery',po_id:'po',po_number:'PO-123'});
  const disbursement=await s.TreasuryTransaction.create({...movement,source:'supplier_payment',transaction_type:'expense',source_document_id:purchase.id});
  const historyRows=(await cashierAction(client,user,history)).rows;
  const transferRow=historyRows.find(row=>row.id===transfer.id);
  assert.equal(transferRow.journal_number,'JV-1');
  assert.equal(transferRow.counterparty_account_name,'');assert.equal(transferRow.memo,'');
  assert.equal(JSON.stringify(historyRows).includes('Private Bank'),false);
  const orphan=historyRows.find(row=>row.id===legacy.id);
  assert.deepEqual([orphan.memo,orphan.reference,orphan.party_name,orphan.source_document_number],['','','','']);
  assert.equal(historyRows.some(row=>row.transaction_number==='BANK-IN'),false);
  const purpose=historyRows.find(row=>row.id===expense.id);
  assert.deepEqual([purpose.memo,purpose.reference,purpose.source_document_number],['Fuel for tomorrow’s deliveries','HANDWRITTEN-1','EXP-01']);
  assert.equal(historyRows.find(row=>row.id===old.id).memo,'Replacement of broken thermostat');
  assert.deepEqual(historyRows.find(row=>row.id===disbursement.id).related_document_numbers,[]);
  const adminRows=(await cashierAction(client,{...user,role:'admin'},history)).rows;
  assert.deepEqual(adminRows.find(row=>row.id===disbursement.id).related_document_numbers,['PO-123']);
  assert.equal(adminRows.find(row=>row.id===transfer.id).counterparty_account_name,'Private Bank');
  assert.equal(adminRows.find(row=>row.id===legacy.id).party_name,'');
});
