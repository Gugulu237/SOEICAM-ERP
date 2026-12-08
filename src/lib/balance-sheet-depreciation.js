import {ledgerStatuses} from '../server/domain/journal-validation.js';

const cents = value => Math.round(Number(value || 0) * 100);
const add = (map, id, amount) => map.set(id, (map.get(id) || 0) + amount);

// Use the posted cost account for the gross amount, even if several registered
// assets share it. Allocate a shared contra account only from linked journals.
export function fixedAssetPosition(position, {assets = [], entries = [], journalsById = {}, lines = []}, toDate) {
  const accounts = new Map(position.assets.map(row => [row.id, row]));
  const linked = assets.filter(a => a.asset_account_id !== a.accum_dep_account_id &&
    accounts.has(a.asset_account_id) && accounts.has(a.accum_dep_account_id));
  if (!linked.length) return null;
  const byAsset = new Map(linked.map(a => [a.id, a]));
  const costs = new Set(linked.map(a => a.asset_account_id));
  const contra = new Set(linked.map(a => a.accum_dep_account_id));
  const byEntry = new Map(entries.map(entry => [entry.id, entry]));
  const byJournal = new Map(entries.filter(entry => entry.journal_id).map(entry => [entry.journal_id, entry]));
  const byCost = new Map(), byContra = new Map();

  // The first recorded monthly charge preserves any depreciation brought forward.
  // A later schedule revision can change the current plan's opening amount.
  const earliest = new Map();
  for (const entry of entries) {
    const prior = earliest.get(entry.asset_id);
    if (!prior || entry.depreciation_date < prior.depreciation_date) earliest.set(entry.asset_id, entry);
  }
  const opening = new Map();
  for (const asset of linked) {
    if (!asset.opening_batch_id || !asset.journal_id) continue;
    const first = earliest.get(asset.id);
    const amount = first ? cents(first.accumulated_after) - cents(first.amount) : cents(asset.accumulated_depreciation);
    if (amount <= 0) continue;
    const key = asset.journal_id + '/' + asset.accum_dep_account_id;
    const shares = opening.get(key) || [];
    shares.push({asset, amount});
    opening.set(key, shares);
  }

  const openingBalances = new Map();
  for (const line of lines) {
    if (!contra.has(line.account_id)) continue;
    const journal = journalsById[line.journal_id];
    if (!journal || !ledgerStatuses.includes(journal.status) || journal.entry_date > toDate) continue;
    const original = journal.reversal_of ? journalsById[journal.reversal_of] : journal;
    if (!original) continue;
    const amount = cents(line.credit) - cents(line.debit);
    const entry = byJournal.get(original.id) || (original.source_document_type === 'DepreciationEntry' && byEntry.get(original.source_document_id));
    let asset = entry && (!entry.journal_id || entry.journal_id === original.id) && byAsset.get(entry.asset_id);
    if (!asset && original.source_document_type === 'AssetDisposal' && original.source_document_id?.startsWith('disposal-')) {
      asset = byAsset.get(original.source_document_id.slice('disposal-'.length));
    }
    if (asset && asset.accum_dep_account_id === line.account_id) {
      add(byCost, asset.asset_account_id, amount);
      add(byContra, line.account_id, amount);
    } else if (original.source_document_type === 'OpeningBalances') {
      add(openingBalances, original.id + '/' + line.account_id, amount);
    }
  }
  for (const [key, shares] of opening) {
    const posted = openingBalances.get(key) || 0;
    if (shares.reduce((n, share) => n + share.amount, 0) > posted) continue;
    for (const {asset, amount} of shares) {
      add(byCost, asset.asset_account_id, amount);
      add(byContra, asset.accum_dep_account_id, amount);
    }
  }

  const rows = [], controls = [], otherAssets = [];
  for (const account of position.assets) {
    const gross = cents(account.amount);
    if (costs.has(account.id)) {
      const depreciation = byCost.get(account.id) || 0;
      if (gross || depreciation) rows.push({account, gross: gross / 100, depreciation: depreciation / 100, net: (gross - depreciation) / 100});
    } else if (contra.has(account.id)) {
      controls.push(account);
      const remaining = -gross - (byContra.get(account.id) || 0);
      if (remaining) rows.push({account, unallocated: true, gross: 0, depreciation: remaining / 100, net: -remaining / 100});
    } else {
      otherAssets.push(account);
    }
  }
  const total = key => rows.reduce((sum, row) => sum + cents(row[key]), 0) / 100;
  return {rows, controls, otherAssets, gross: total('gross'), depreciation: total('depreciation'), net: total('net')};
}
