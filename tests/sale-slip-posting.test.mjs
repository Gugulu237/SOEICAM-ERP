import assert from 'node:assert/strict';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {invoiceDefaults} from '../src/lib/invoice-documents.js';
import {SALE_SLIP_POLICY} from '../src/server/domain/sale-slip.js';
import {date, fixture as cashierFixture, functionRoute, request} from './helpers/cashier.mjs';
import {fieldHandler, fixture as fieldFixture, user, validSupply} from './helpers/commercial-supply.mjs';
import {fixtureSaleSlip} from './helpers/sale-slip.mjs';

const manager = {id:'slip-manager', role:'admin', full_name:'Sales Manager'};
const options = invoiceDefaults({business_name:'Customer A'});

test('supplied orders and standalone invoices bind the uploaded slip to one financial posting', async () => {
  const db = new PGlite();
  try {
    const {client,entities:s} = await cashierFixture(db);
    client.auth.me = async () => manager;
    // Supplied-order retries look up their server-selected AuditLog primary key.
    const createAudit = s.AuditLog.create;
    s.AuditLog.create = async value => {
      if (!value.id?.startsWith('SSO-')) return createAudit(value);
      await db.query('INSERT INTO fixture_entity VALUES ($1,$2,$3)',['AuditLog',value.id,JSON.stringify(value)]);
      return value;
    };
    globalThis.__cashierClient = client;
    globalThis.__cashierTransaction = async fn => {
      await db.exec('BEGIN');
      try { const result = await fn(); await db.exec('COMMIT'); return result; }
      catch (error) { await db.exec('ROLLBACK'); throw error; }
    };
    const route = await functionRoute();
    const call = async body => {
      const response = await route(request(body), {params:Promise.resolve({name:'fieldOps'})});
      const reply = await response.json();
      if (!response.ok) throw Error(reply.error);
      return reply;
    };
    const snapshot = async () => (await db.query('SELECT * FROM fixture_entity ORDER BY entity,id')).rows;
    await s.CompanySettings.update('settings',{company_name:'SOEICAM',next_invoice_number:1});
    await s.StockBalance.update('stock',{warehouse_id:'factory'});
    const body = {action:'recordSuppliedOrder',requestKey:crypto.randomUUID(),sourceType:'warehouse',warehouseId:'factory',
      customerId:'customer-a',sellerId:'cashier',date,paymentType:'cash',treasuryAccountId:'bank',expectedTotal:500,
      lines:[{product_id:'product-a',quantity:1,unit_price:500,discount_pct:0}]};
    const before = await snapshot();
    for (const proof of [
      {receiptReference:'R-55'},
      {receiptFileUris:['https://example.test/a.jpg']},
      {receiptFileUris:['private/' + crypto.randomUUID()]},
      {receiptFileUris:fixtureSaleSlip('another-uploader')},
    ]) {
      await assert.rejects(call({...body,...proof}),/photo|receipt|slip/i);
      assert.deepEqual(await snapshot(),before);
    }
    const receiptFileUris = fixtureSaleSlip(manager.id);
    const saved = await call({...body,receiptFileUris});
    const invoice = await s.Invoice.get(saved.invoiceId);
    assert.deepEqual(invoice.receipt_file_uris,receiptFileUris);
    assert.deepEqual(saved.order.receipt_file_uris,receiptFileUris);
    assert.equal(invoice.sale_slip_policy,SALE_SLIP_POLICY);
    assert.equal(invoice.receipt_reference,'');
    assert.equal((await s.TreasuryTransaction.list())[0].reference,invoice.invoice_number);
    const committed = await snapshot();
    assert.equal((await call({...body,receiptFileUris})).reused,true);
    await assert.rejects(call({...body,receiptFileUris:fixtureSaleSlip(manager.id)}),/different supply/);
    await assert.rejects(call({...body,requestKey:crypto.randomUUID(),receiptFileUris}),/another sale/);
    assert.deepEqual(await snapshot(),committed);

    const draft = await s.SalesOrder.create({order_number:'SO-DRAFT',customer_id:'customer-a',warehouse_id:'factory',
      order_date:date,payment_type:'credit',status:'draft',subtotal:500,tax_total:0,total:500,receipt_reference:'OLD-REF'});
    await s.SalesOrderLine.create({order_id:draft.id,product_id:'product-a',quantity:1,unit:'ea',unit_price:500,tax_rate:0,tax_amount:0,total:500});
    const issue = {action:'createSalesInvoice',sourceType:'order',sourceId:draft.id,invoiceDate:date,dueDate:date,options};
    const beforeDraft = await snapshot();
    await assert.rejects(call(issue),/receipt photo/);
    await assert.rejects(call({...issue,receiptFileUris}),/another sale/);
    assert.deepEqual(await snapshot(),beforeDraft);
    const creditSlip = fixtureSaleSlip(manager.id);
    const creditInvoice = await call({...issue,receiptFileUris:creditSlip});
    assert.deepEqual((await s.Invoice.get(creditInvoice.invoice.id)).receipt_file_uris,creditSlip);
    assert.equal((await s.Customer.get('customer-a')).balance,500);
    assert.equal((await s.SalesOrder.get(draft.id)).receipt_reference,'OLD-REF');
    const posted = await snapshot();
    assert.equal((await call(issue)).reused,true);
    await assert.rejects(call({...issue,receiptFileUris:fixtureSaleSlip(manager.id)}),/original sales evidence/);
    assert.deepEqual(await snapshot(),posted);
  } finally {
    delete globalThis.__cashierClient;
    delete globalThis.__cashierTransaction;
    await db.close();
  }
});

test('two field sales to the same outlet on one day each accept their own photo without a typed number', async () => {
  const {client,tables} = fieldFixture(), handler = await fieldHandler();
  globalThis.__dailySupplyClient = client;
  try {
    const call = async body => {
      const response = await handler(request(body)), result = await response.json();
      if (!response.ok) throw Error(result.error);
      return result;
    };
    const cash = validSupply({receiptReference:undefined});
    await assert.rejects(call({...cash,receiptReference:'OLD-55',receiptFileUris:[]}),/photograph/);
    assert.equal(tables.FieldSale.length,0);
    const first = await call(cash);
    const credit = validSupply({receiptReference:undefined,paymentType:'credit',amountCollected:0});
    const second = await call(credit);
    for (const [result,input] of [[first,cash],[second,credit]]) {
      assert.deepEqual(result.sale.receipt_file_uris,input.receiptFileUris);
      assert.equal(result.sale.sale_slip_policy,SALE_SLIP_POLICY);
      assert.equal(result.sale.receipt_reference,'');
      assert.equal(result.sale.status,'approved_posted');
    }
    assert.equal(tables.CashCollection[0].reference,first.sale.sale_number);
    const after = structuredClone(tables);
    assert.equal((await call(cash)).reused,true);
    await assert.rejects(call({...cash,receiptFileUris:fixtureSaleSlip(user.id)}),/different details/);
    assert.deepEqual(tables,after);
  } finally { delete globalThis.__dailySupplyClient; }
});
