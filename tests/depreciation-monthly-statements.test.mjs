import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { financialPosition } from '../src/lib/financial-position.js';
import { syncAutomaticDepreciation } from '../src/server/domain/automatic-depreciation.js';
import { fixedAssetAction } from '../src/server/domain/fixed-assets.js';
import { assetTestDatabase } from './helpers/asset-test-database.mjs';
import { postJournal } from '../src/server/domain/field-ops.js';
import { featureContext } from '../src/server/feature-access.js';
import { assertModule, catalogueFromStored, decorateEmployee } from '../src/server/domain/role-catalogue.js';

// Load the same calculations used by the statement pages without a browser API client.
const bundle = await build({
  entryPoints: ['src/lib/statements.js'], bundle: true, platform: 'node', format: 'esm',
  write: false, tsconfig: 'jsconfig.json',
  plugins: [{ name: 'offline-statements', setup(builder) {
    builder.onResolve({ filter: /^@\/api\/erpClient$/ }, () => ({ path: 'erpClient', namespace: 'offline' }));
    builder.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({ contents: 'export const erp = {};' }));
  } }],
});
const { computeActivity, computeTrialBalance, netProfit } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')
);

test('an accountant schedules a previously purchased freezer and its monthly charges agree with historical statements', async t => {
  const { entities, transaction, close } = await assetTestDatabase();
  t.after(close);
  await entities.CompanySettings.create({ company_name: 'SOEICAM fixture', next_journal_number: 1 });
  const accounts = [
    ['freezer', 'Refrigeration equipment', 'asset', 'debit'],
    ['accumulated', 'Accumulated Depreciation', 'asset', 'credit'],
    ['expense', 'Depreciation Expense', 'expense', 'debit'],
    ['payable', 'Equipment supplier', 'liability', 'credit'],
  ].map(([id, name, account_type, normal_balance]) => ({
    id, account_number: id, name, account_type, normal_balance, balance: 0, currency: 'XAF', is_active: true, is_posting: true,
  }));
  for (const account of accounts) await entities.Account.create(account);
  const user = { id: 'accountant', role: 'user' };
  const roleCatalogue = catalogueFromStored();
  const employee = decorateEmployee(user, { id: 'employee', user_id: user.id, role: 'warehouse_manager', status: 'active' }, roleCatalogue);
  const action = body => transaction(() => {
    const context = featureContext({ user, employee, roleCatalogue }, 'accounting', 'admin', body.action);
    const client = { asServiceRole: { entities }, auth: { staff: async () => context.employee, assertModule: key => assertModule(context, key) } };
    return fixedAssetAction(client, context.user, body);
  });

  const { journal: purchase } = await transaction(() => postJournal({ entities }, {
    entryDate: '2020-01-03', description: 'Purchase of display freezer on credit', sourceModule: 'purchases',
    sourceDocumentType: 'Bill', sourceDocumentId: 'EQUIP-101', userId: user.id,
    lines: [{ account_id: 'freezer', debit: 1200000, credit: 0 }, { account_id: 'payable', debit: 0, credit: 1200000 }],
  }));
  const originalLines = await entities.JournalLine.filter({ journal_id: purchase.id }, 'id');
  const workspace = await action({ action: 'assetAccountWorkspace', accountId: 'freezer' });
  assert.equal(workspace.unassigned_cost, 1200000);
  assert.equal(workspace.cost_sources[0].id, purchase.id);
  const { asset } = await action({
    action: 'assetLinkAccount', accountId: 'freezer', workspaceToken: workspace.token,
    requestKey: crypto.randomUUID(), confirmExistingCost: true, reference: 'EQUIP-101',
    data: {
      name: 'Display freezer', acquisition_cost: 1200000, salvage_value: 0,
      acquisition_date: '2020-01-03', in_service_date: '2020-01-03', useful_life_months: 60,
      accum_dep_account_id: 'accumulated', expense_account_id: 'expense',
    },
  });
  await action({
    action: 'assetUpdatePlan', assetId: asset.id, revision: asset.asset_revision, changeSchedule: true,
    rateMode: 'rate', annualRate: 18, salvageValue: 0, automaticDepreciationEnabled: true,
  });
  const saved = await entities.FixedAsset.get(asset.id);
  assert.equal(saved.registration_source, 'existing_account_cost');
  assert.equal(saved.depreciation_plan.annual_rate, 18);
  assert.equal(saved.automatic_depreciation.authorized_by, user.id);
  assert.equal(saved.asset_account_id, 'freezer');
  assert.equal(saved.accum_dep_account_id, 'accumulated');
  assert.equal(saved.expense_account_id, 'expense');
  const automatic = date => syncAutomaticDepreciation(entities, transaction, { date });
  assert.equal((await automatic('2020-02-01')).posted, 1);
  const preview = await action({ action: 'assetDepreciationPreview', assetId: asset.id, month: '2020-02' });
  const post = {
    action: 'assetRunDepreciation', assetId: asset.id, month: '2020-02', previewToken: preview.token, requestKey: crypto.randomUUID(),
  };
  assert.equal((await action(post)).posted, 1);
  assert.equal((await action(post)).reused, true);
  assert.equal((await automatic('2020-03-01')).posted, 0);
  const entries = await entities.DepreciationEntry.list('depreciation_date');
  assert.deepEqual(entries.map(row => [row.period_label, row.amount, row.posting_mode]), [
    ['2020-01', 18000, 'automatic'], ['2020-02', 18000, 'reviewed'],
  ]);
  for (const entry of entries) {
    const lines = await entities.JournalLine.filter({journal_id:entry.journal_id}, 'account_id');
    assert.deepEqual(lines.map(line => [line.account_id, line.debit, line.credit]), [
      ['accumulated', 0, 18000], ['expense', 18000, 0],
    ]);
  }
  assert.deepEqual(await entities.JournalEntry.get(purchase.id), purchase);
  assert.deepEqual(await entities.JournalLine.filter({ journal_id: purchase.id }, 'id'), originalLines);
  assert.equal((await entities.TreasuryTransaction.list()).length, 0);
  assert.equal((await entities.FixedAsset.get(asset.id)).net_book_value, 1164000);

  const journals = await entities.JournalEntry.list();
  assert.equal(journals.length, 3);
  const ledger = {
    accounts: await entities.Account.list(),
    journalsById: Object.fromEntries(journals.map(journal => [journal.id, journal])),
    lines: await entities.JournalLine.list(),
  };
  for (const [fromDate, toDate, expectedProfit, accumulated] of [
    ['2020-01-01', '2020-01-30', 0, 0],
    ['2020-01-01', '2020-01-31', -18000, 18000],
    ['2020-02-01', '2020-02-29', -18000, 36000],
    ['2020-01-01', '2020-02-29', -36000, 36000],
  ]) {
    const input = { ...ledger, fromDate, toDate };
    const activity = computeActivity(input);
    assert.equal(netProfit(ledger.accounts, activity), expectedProfit, toDate);
    assert.equal(activity.expense?.period ?? 0, Math.abs(expectedProfit));
    const { rows } = computeTrialBalance(input);
    const balances = Object.fromEntries(rows.map(row => [row.id, { debit: row.closingDebit, credit: row.closingCredit }]));
    const position = financialPosition(ledger.accounts, balances);
    const contraAsset = position.assets.find(row => row.id === 'accumulated');
    assert.equal(contraAsset.amount, accumulated === 0 ? 0 : -accumulated);
    assert.equal(position.totalAssets, 1200000 - accumulated);
    assert.equal(position.totalLiabilities, 1200000);
    assert.equal(position.difference, 0);
  }
});
