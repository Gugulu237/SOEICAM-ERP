import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCashFlow, cashFlowDates, cashFlowCsv, cashPool, cashSpending, classifyCashAccount } from '../src/lib/cash-flow.js';
import { functionRoute, request, fixture } from './helpers/cashier.mjs';
import { isReadOnlyFunction } from '../src/lib/function-actions.js';

function ledger() {
  const accounts = [
    ['cash', 'Cash on hand', 'asset'], ['bank', 'Bank', 'asset'], ['transit', 'Commercial cash held', 'asset'], ['reserve', 'Replacement savings', 'asset'],
    ['sales', 'Product sales', 'revenue'], ['ar', 'Customer receivables', 'asset'], ['stock', 'Raw material inventory', 'asset'], ['cogs', 'Cost of goods', 'cogs'],
    ['payable', 'Trade payables', 'liability'], ['capital', 'Share capital', 'equity'], ['machine', 'Production machinery', 'asset'], ['accum', 'Accumulated depreciation', 'asset'],
    ['depreciation', 'Depreciation', 'expense'], ['loan', 'Bank loan', 'liability'], ['interest', 'Loan interest expense', 'expense'], ['salary', 'Salaries', 'expense'],
    ['fuel', 'Distribution fuel', 'expense'], ['tax', 'VAT payable', 'liability'], ['fees', 'Bank fees', 'expense'], ['gain', 'Asset disposal gain', 'other_income'], ['unknown', 'Suspense', 'liability'],
  ].map(([id, name, account_type]) => ({ id, name, account_number: id === 'transit' ? '1030' : id, account_type, normal_balance: ['liability', 'equity', 'revenue'].includes(account_type) || id === 'accum' ? 'credit' : 'debit', is_treasury: ['cash', 'bank', 'reserve','transit'].includes(id), balance: 0 }));
  const journals = [], lines = [];
  const add = (id, date, rows, extra = {}) => {
    const j = { id, journal_number: 'JV-' + id, entry_date: date, status: 'posted', ...extra }; journals.push(j);
    for (const [account_id, debit, credit] of rows) {
      lines.push({ id: 'line-' + lines.length, journal_id: id, account_id, debit, credit, status: j.status === 'draft' ? 'draft' : 'posted' });
      if (j.status !== 'draft') accounts.find(a => a.id === account_id).balance += (debit - credit) * (accounts.find(a => a.id === account_id).normal_balance === 'credit' ? -1 : 1);
    }
    return j;
  };
  const run = (from = '2026-10-01', to = '2026-10-31', evidence = {}) => buildCashFlow({ accounts, journals, cashLines: lines.filter(l => cashPool(accounts, []).some(a=>a.id===l.account_id)), periodLines: lines, from, to, ...evidence });
  return { accounts, journals, lines, add, run };
}

test('commercial cash sale, partial handover and replacement transfer count cash exactly once', () => {
  const l = ledger(); l.add('open', '2026-09-30', [['cash', 1000, 0], ['capital', 0, 1000]]);
  l.add('sale', '2026-10-01', [['transit', 600, 0], ['ar', 400, 0], ['sales', 0, 900], ['tax', 0, 100], ['cogs', 300, 0], ['stock', 0, 300]], { source_module: 'field_sales', source_document_type: 'FieldSale' });
  l.add('handover', '2026-10-02', [['cash', 400, 0], ['transit', 0, 400]]);
  l.add('reserve', '2026-10-03', [['reserve', 100, 0], ['cash', 0, 100]], { source_module: 'assets', source_document_type: 'AssetReplacementFunding' });
  l.add('depreciation', '2026-10-31', [['depreciation', 100, 0], ['accum', 0, 100]]);
  l.add('draft', '2026-10-01', [['cash', 777, 0], ['sales', 0, 777]], { status: 'draft' });
  const r = l.run(); assert.equal(r.opening, 1000); assert.equal(r.inflow, 600); assert.equal(r.outflow, 0); assert.equal(r.closing, 1600); assert.equal(r.internal_transfers, 500);
  assert.equal(r.history.length, 3); assert.equal(r.components.find(a => a.account_id === 'transit').closing, 200); assert.equal(r.activities[0].net, 600); assert.deepEqual(r.issues, []);
});

test('gross operating, investing and financing flows reconcile with exact split of debt and interest', () => {
  const l = ledger(); l.add('open', '2026-09-30', [['bank', 10000, 0], ['capital', 0, 10000]]);
  for (const [id, account, value] of [['supplier', 'payable', 500], ['wages', 'salary', 250], ['fuel', 'fuel', 100], ['tax', 'tax', 50]]) l.add(id, '2026-10-02', [[account, value, 0], ['bank', 0, value]]);
  l.add('machine', '2026-10-03', [['machine', 1200, 0], ['bank', 0, 1200]], { source_module: 'assets', source_document_type: 'FixedAsset' });
  l.add('loan', '2026-10-04', [['bank', 2000, 0], ['loan', 0, 2000]]);
  l.add('repayment', '2026-10-05', [['loan', 300, 0], ['interest', 30, 0], ['bank', 0, 330]]);
  l.add('disposal', '2026-10-06', [['bank', 400, 0], ['accum', 700, 0], ['machine', 0, 1000], ['gain', 0, 100]], { source_module: 'assets', source_document_type: 'AssetDisposal' });
  const r = l.run(); assert.deepEqual(r.activities.slice(0, 3).map(a => [a.inflow, a.outflow, a.net]), [[0, 930, -930], [400, 1200, -800], [2000, 300, 1700]]);
  assert.equal(r.closing, 9970); assert.equal(r.reconciliation_difference, 0); assert.deepEqual(r.issues, []);
});

test('transfer with a fee reports only the fee as an external payment', () => {
  const l = ledger(); l.add('open', '2026-09-30', [['cash', 100, 0], ['capital', 0, 100]]);
  l.add('deposit', '2026-10-01', [['bank', 98, 0], ['fees', 2, 0], ['cash', 0, 100]]);
  const r = l.run(); assert.equal(r.internal_transfers, 98); assert.equal(r.outflow, 2); assert.equal(r.inflow, 0); assert.equal(r.closing, 98);
});

test('fixed asset costs group register-linked and direct purchases while preserving other uses of cash', () => {
  const l = ledger();
  l.accounts.push(
    {id:'durable', account_number:'X-80', name:'Long-term holdings', account_type:'asset', normal_balance:'debit', subtype:'fixed_asset', cash_flow_category:'investing', is_posting:false, balance:0},
    {id:'fixtures', parent_id:'durable', account_number:'X-80-1', name:'Zone A', account_type:'asset', normal_balance:'debit', is_posting:false, balance:0},
    {id:'rack', parent_id:'fixtures', account_number:'X-81', name:'Châssis A', account_type:'asset', normal_balance:'debit', balance:0},
    {id:'oven', account_number:'X-82', name:'Module B', account_type:'asset', normal_balance:'debit', balance:0},
    {id:'suspense', account_number:'X-83', name:'Holding account', account_type:'asset', normal_balance:'debit', balance:0}
  );
  l.add('begin', '2026-09-29', [['bank', 2000, 0], ['capital', 0, 2000]]);
  l.add('rack-and-delivery', '2026-10-02', [['rack', 110.75, 0], ['fuel', 6.60, 0], ['bank', 0, 117.35]], {source_module:'manual'});
  l.add('oven-purchase', '2026-10-03', [['oven', 213.40, 0], ['bank', 0, 213.40]]);
  l.add('equipment-purchase', '2026-10-04', [['machine', 80, 0], ['bank', 0, 80]], {source_module:'assets', source_document_type:'FixedAsset'});
  l.add('label-only', '2026-10-05', [['suspense', 13, 0], ['bank', 0, 13]], {description:'Purchase of an oven'});
  l.add('unpaid-acquisition', '2026-10-06', [['rack', 95, 0], ['payable', 0, 95]]);
  l.add('wear', '2026-10-06', [['depreciation', 15, 0], ['accum', 0, 15]]);
  l.add('reserve-transfer', '2026-10-07', [['reserve', 60, 0], ['bank', 0, 60]]);
  const r = l.run(undefined, undefined, {fixedAssetAccountIds:['oven']});
  const investing = r.activities.find(activity => activity.key === 'investing');
  assert.deepEqual(investing.operations.map(op => [op.label,op.inflow,op.outflow,op.net]), [
    ['Fixed asset purchases', 0, 404.15, -404.15],
  ]);
  assert.equal(r.activities.find(activity => activity.key === 'operating').outflow, 6.60);
  assert.equal(r.activities.find(activity => activity.key === 'unclassified').outflow, 13);
  assert.deepEqual(r.history.filter(h => h.review).map(h => h.id), ['label-only']);
  assert.deepEqual(r.history.filter(h => h.allocations.some(a => a.activity === 'investing')).map(h => h.id), [
    'rack-and-delivery', 'oven-purchase', 'equipment-purchase',
  ]);
  assert.equal(r.opening, 2000);
  assert.equal(r.internal_transfers, 60);
  assert.equal(r.closing, 1576.25);
  assert.equal(r.reconciliation_difference, 0);
});

test('supplier advances and their refunds stay in supplier cash flows instead of customer collections', () => {
  const l = ledger();
  l.accounts.push({ id: 'advance', account_number: '1501', name: 'Prepaid purchases / Supplier receivables', account_type: 'asset', normal_balance: 'debit', balance: 0 });
  l.add('open', '2026-09-30', [['bank', 1000, 0], ['capital', 0, 1000]]);
  l.add('advance', '2026-10-01', [['advance', 300, 0], ['bank', 0, 300]]);
  l.add('refund', '2026-10-02', [['bank', 50, 0], ['advance', 0, 50]]);
  const r = l.run(), supplier = r.activities[0].rows.find(row => row.account_id === 'advance');
  assert.equal(supplier.label, 'Suppliers, raw materials and packaging');
  assert.equal(supplier.inflow, 50); assert.equal(supplier.outflow, 300);
  assert.equal(r.closing, 750); assert.equal(r.reconciliation_difference, 0);
  assert.equal(classifyCashAccount({account_type:'asset',name:'Avances et créances fournisseurs'}).label, supplier.label);
  assert.equal(classifyCashAccount({account_type:'asset',name:'Customer receivables'}).label, 'Collections on customer balances');
});

test('a part-cash asset acquisition and its later reversal follow the paid amount and reporting dates', () => {
  const l = ledger();
  l.accounts.find(a => a.id === 'machine').subtype = 'fixed_asset';
  l.add('begin', '2026-09-29', [['bank', 300, 0], ['capital', 0, 300]]);
  l.add('asset-bill', '2026-10-01', [['machine', 235, 0], ['payable', 0, 235]],
    {source_module:'assets', source_document_type:'FixedAsset'});
  const paid = l.add('part-cash', '2026-10-03', [['machine', 160, 0], ['payable', 0, 109.75], ['bank', 0, 50.25]]);
  paid.status = 'reversed';
  paid.reversed_by_journal = 'refund';
  l.add('operating-bill', '2026-10-04', [['payable', 28.75, 0], ['bank', 0, 28.75]],
    {description:'Packaging for machine delivery'});
  l.add('refund', '2026-11-02', [['bank', 50.25, 0], ['payable', 109.75, 0], ['machine', 0, 160]], {reversal_of:'part-cash'});
  const october = l.run('2026-10-01', '2026-10-31');
  const november = l.run('2026-11-01', '2026-11-30');
  const invest = report => report.activities.find(activity => activity.key === 'investing').operations;
  assert.deepEqual(invest(october).map(op => [op.label, op.inflow, op.outflow]), [['Fixed asset purchases', 0, 50.25]]);
  assert.deepEqual(invest(november).map(op => [op.label, op.inflow, op.outflow]), [['Fixed asset purchases', 50.25, 0]]);
  assert.equal(october.activities.find(activity => activity.key === 'operating').outflow, 28.75);
  assert.deepEqual(october.history.map(h => h.id), ['part-cash', 'operating-bill']);
  assert.equal(october.closing, 221);
  assert.equal(november.opening, october.closing);
  assert.equal(november.closing, 271.25);
  assert.equal(november.reconciliation_difference, 0);
});

test('new-company cash imports reconcile in the CSV account rows while noncash opening stock stays outside cash flow', () => {
  const l = ledger();
  l.add('opening-cash', '2026-10-01', [['bank', 500, 0], ['capital', 0, 500]], {source_module:'opening_balances'});
  l.add('opening-stock', '2026-10-01', [['stock', 900, 0], ['capital', 0, 900]], {source_module:'opening_balances'});
  l.add('transfer', '2026-10-02', [['cash', 100, 0], ['bank', 0, 100]]);
  l.add('payment', '2026-10-03', [['payable', 50, 0], ['bank', 0, 50]]);
  const r = l.run(), csv = cashFlowCsv(r);
  assert.equal(r.opening, 0); assert.equal(r.opening_adjustments, 500); assert.equal(r.inflow, 0); assert.equal(r.outflow, 50); assert.equal(r.closing, 450); assert.equal(r.internal_transfers, 100);
  assert.equal(r.history.length, 2); assert.equal(r.reconciliation_difference, 0);
  assert.match(csv, /"Cash account","Opening","Opening balance imports","Debits","Credits","Closing"/);
  assert.match(csv, /"bank Bank","0","500","0","150","350"/);
  assert.match(csv, /"cash Cash on hand","0","0","100","0","100"/);
});

test('dated reversals retain the original movement and reverse the same source classification', () => {
  const l = ledger(); const original = l.add('sale', '2026-09-30', [['cash', 100, 0], ['sales', 0, 100], ['cogs', 50, 0], ['stock', 0, 50]], { source_module: 'sales', source_document_type: 'Invoice' });
  original.status = 'reversed'; original.reversed_by_journal = 'reverse';
  l.add('reverse', '2026-10-01', [['cash', 0, 100], ['sales', 100, 0], ['cogs', 0, 50], ['stock', 50, 0]], { source_module: 'sales', source_document_type: 'reversal', reversal_of: 'sale' });
  const before = l.run('2026-09-01', '2026-09-30'); assert.equal(before.inflow, 100); assert.equal(before.closing, 100);
  const after = l.run(); assert.equal(after.opening, 100); assert.equal(after.outflow, 100); assert.equal(after.closing, 0); assert.equal(after.activities[0].outflow, 100);
});

test('ambiguous compound journals retain gross cash and request review even when net is zero', () => {
  const l = ledger(); l.add('mixed', '2026-10-01', [['cash', 100, 0], ['bank', 0, 100], ['loan', 100, 0], ['sales', 0, 100]]);
  const r = l.run(); assert.equal(r.inflow, 100); assert.equal(r.outflow, 100); assert.equal(r.internal_transfers, 0); assert.equal(r.activities[3].inflow, 100); assert.match(r.history[0].review, /Compound/);
});

test('an unidentified capital and operating split is reviewable, and a bad account tree never implies investing', () => {
  const l = ledger();
  l.accounts.find(a => a.id === 'machine').subtype = 'fixed_asset';
  l.accounts.push(
    {id:'loop-a', parent_id:'loop-b', account_number:'P1', name:'Unmapped A', account_type:'asset', normal_balance:'debit', balance:0},
    {id:'loop-b', parent_id:'loop-a', account_number:'P2', name:'Unmapped B', account_type:'asset', normal_balance:'debit', balance:0},
    {id:'detached', parent_id:'absent', account_number:'P3', name:'Unmapped C', account_type:'asset', normal_balance:'debit', balance:0}
  );
  l.add('begin', '2026-09-30', [['cash', 500, 0], ['capital', 0, 500]]);
  l.add('unclear', '2026-10-01', [['machine', 140, 0], ['fuel', 40, 0], ['payable', 0, 80], ['cash', 0, 100]]);
  l.add('unclear-asset-document', '2026-10-01', [['machine', 25, 0], ['fuel', 15, 0], ['payable', 0, 10], ['cash', 0, 30]],
    {source_module:'assets', source_document_type:'FixedAsset'});
  l.add('broken', '2026-10-02', [['loop-a', 7, 0], ['detached', 3, 0], ['cash', 0, 10]]);
  const report = l.run();
  assert.equal(report.activities.find(activity => activity.key === 'investing').outflow, 0);
  assert.equal(report.activities.find(activity => activity.key === 'unclassified').outflow, 140);
  assert.ok(report.history.every(entry => entry.review));
  assert.equal(report.closing, 360);
});

test('configured account activity wins and unposted opening balances remain visible discrepancies', () => {
  const l = ledger(); l.accounts.find(a => a.id === 'unknown').cash_flow_category = 'investing';
  l.add('settlement', '2026-10-01', [['unknown', 20, 0], ['cash', 0, 20]]);
  l.accounts.find(a => a.id === 'cash').balance += 50;
  const r = l.run(); assert.equal(r.activities[1].outflow, 20); assert.equal(r.opening, 0); assert.equal(r.closing, -20); assert.match(r.issues.join(' '), /stored GL balance/);
  assert.equal(classifyCashAccount({ account_type: 'expense', name: 'Interest', cash_flow_category: 'financing' }).activity, 'financing');
});

test('cash pool includes inactive historic accounts, deduplicates shared GL links and rejects invalid currency', () => {
  const l = ledger(); const bank = l.accounts.find(a => a.id === 'bank'); bank.is_active = false;
  const treasury = [{ gl_account_id: 'bank' }, { gl_account_id: 'bank' }]; assert.equal(cashPool(l.accounts, treasury).filter(a => a.id === 'bank').length, 1);
  bank.currency = 'USD'; assert.throws(() => cashPool(l.accounts, treasury), /Convert foreign/);
  assert.throws(() => cashPool(l.accounts, [{ gl_account_id: 'missing' }]), /no matching/);
});

test('bad dates, invalid amounts, unbalanced or incomplete posted histories fail instead of reporting false totals', () => {
  for (const dates of [['2026-02-30', '2026-03-01'], ['2026-10-31', '2026-10-01'], ['', '2026-10-01']]) assert.throws(() => cashFlowDates(...dates));
  const l = ledger(); l.add('bad', '2026-10-01', [['cash', 100, 0], ['sales', 0, 90]]); assert.throws(l.run, /not balanced/);
  l.lines[1].credit = 100; l.lines[0].debit = NaN; assert.throws(l.run, /invalid/);
  l.lines[0].debit = 100;
  assert.throws(() => buildCashFlow({ accounts: l.accounts, journals: l.journals, cashLines: l.lines.slice(0, 1), periodLines: [], from: '2026-10-01', to: '2026-10-31' }), /incomplete/);
});

test('CSV exports all history and protects text formula cells without changing numeric outflows', () => {
  const l = ledger(); l.add('csv', '2026-10-01', [['cash', 100, 0], ['sales', 0, 100]], { description: '=HYPERLINK("bad")', reference: '\t+formula' });
  const csv = cashFlowCsv(l.run()); assert.ok(csv.startsWith('\uFEFF')); assert.match(csv, /'\=HYPERLINK/); assert.match(csv, /'\+formula/); assert.match(csv, /JV-csv/); assert.match(csv, /Opening cash/);
});

test('HTTP report authorizes management, rejects cashier bank access, reads every page and never mutates business records', async () => {
  const env = await fixture();
  env.client.auth.me=async()=>({id:'cashier-login',role:'admin'});
  const l = ledger();
  for (let i = 0; i < 405; i++) l.add('sale-' + i, '2026-10-01', [['cash', 1, 0], ['sales', 0, 1]]);
  env.rows.Account.splice(0, env.rows.Account.length, ...l.accounts); env.rows.JournalEntry.push(...l.journals); env.rows.JournalLine.push(...l.lines); env.rows.TreasuryAccount.length = 0;
  let snapshots = 0;
  globalThis.__cashierClient = env.client; globalThis.__cashierTransaction = async fn => { snapshots++; return fn(); };
  env.client.auth.assertModule = module => assert.equal(module, 'accounting');
  const route = await functionRoute();
  const call = async () => { const response = await route(request({ action: 'cashFlowReport', from: '2026-10-01', to: '2026-10-31' }), { params: Promise.resolve({ name: 'fieldOps' }) }); return { status: response.status, ...await response.json() }; };
  try {
    const before = JSON.stringify(env.rows), result = await call();
    assert.equal(result.status, 200, result.error); assert.equal(result.history.length, 405); assert.equal(result.inflow, 405); assert.equal(result.closing, 405); assert.equal(JSON.stringify(env.rows), before); assert.equal(snapshots, 1); assert.equal(isReadOnlyFunction('fieldOps', 'cashFlowReport'), true);
    env.client.auth.me=async()=>({id:'cashier-login',role:'user'}); env.rows.Employee[0].status = 'inactive'; assert.equal((await call()).status, 400);
    env.rows.Employee[0].status = 'active'; env.client.auth.me=async()=>({id:'cashier-login',role:'user'}); assert.equal((await call()).status,400);
    env.rows.Employee[0].role = 'commercial'; assert.equal((await call()).status, 400);
    env.rows.Employee[0].role = 'cashier'; env.client.auth.me=async()=>({id:'cashier-login',role:'admin'}); env.client.auth.assertModule = () => { throw Error('Accounting module denied'); }; assert.match((await call()).error, /module denied/);
    env.client.auth.me = async () => null; assert.equal((await call()).status, 401);
  } finally { delete globalThis.__cashierClient; delete globalThis.__cashierTransaction; }
});

test('invoices in receivables or collection clearing become cash only for the amount and date received', () => {
  const l=ledger();
  l.accounts.push({id:'pending',account_number:'1050',name:'Undeposited Funds',account_type:'asset',normal_balance:'debit',balance:0});
  const sale={source_module:'sales',source_document_type:'Invoice'};
  l.add('pending-sale','2026-10-01',[['pending',1000,0],['sales',0,1000]],sale);
  l.add('credit-sale','2026-10-01',[['ar',500,0],['sales',0,500]],sale);
  l.add('paid-sale','2026-10-01',[['cash',125,0],['sales',0,125]],sale);
  l.add('payment','2026-11-02',[['bank',450,0],['pending',0,250],['ar',0,200]]);
  l.add('transfer','2026-11-03',[['cash',75,0],['bank',0,75]]);
  l.add('delivery','2026-11-04',[['fuel',50,0],['cash',0,50]]);
  const october=l.run(),november=l.run('2026-11-01','2026-11-30');
  assert.equal(october.inflow,125);
  assert.equal(october.history.length,1);
  assert.equal(november.inflow,450);
  assert.equal(november.internal_transfers,75);
  assert.equal(november.activities[0].operations.find(a=>a.label==='Collections on customer balances').inflow,450);
  assert.deepEqual(cashSpending(november).map(row=>[row.purpose,row.outflow]),[['Distribution fuel',50]]);
  assert.equal(november.opening,125);
  assert.equal(november.closing,525);
  assert.equal(november.reconciliation_difference,0);
});
