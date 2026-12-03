import {purchaseItemPostings} from '../../lib/item-posting.js';
import {validPostingRuleAccount} from '../../lib/posting-rule-types.js';
import {readRecords} from './commercial-workspace.js';
import {journalCents} from './journal-validation.js';

// Newly purchased materials follow their item account. A recovered lot keeps
// the balance-sheet account it was received into, including historic receipts.
export async function productionMaterialPostings(stores, materials, {total, fallback}) {
  const ordinary = [], recovered = new Map();
  let ordinaryCents = 0, issuedCents = 0;
  for (const material of materials) {
    const cents = journalCents(material.total);
    let remainder = cents;
    for (const layer of material.layers || []) {
      if (!layer.inventoryAccountId) continue;
      if (layer.totalValue == null) throw Error('Reconcile the original value of the recovered packaging lot.');
      const value = journalCents(layer.totalValue);
      if (value > remainder) throw Error('Reconcile the recovered packaging cost with the material issue.');
      if (value) recovered.set(layer.inventoryAccountId, (recovered.get(layer.inventoryAccountId) || 0) + value);
      remainder -= value;
    }
    if (remainder > 0) ordinary.push({product_id:material.product_id, total:remainder / 100});
    ordinaryCents += remainder;
    issuedCents += cents;
  }
  if (issuedCents !== journalCents(total)) throw Error('Material costs do not match the production total.');
  const lines = await purchaseItemPostings(stores, ordinary, {total:ordinaryCents / 100, fallback});
  if (!recovered.size) return lines;
  const treasury = new Set((await readRecords(stores.TreasuryAccount)).map(row => row.gl_account_id));
  for (const [id, cents] of recovered) {
    const account = await stores.Account.get(id);
    if (!validPostingRuleAccount(account, 'packaging_inventory') || account.is_control_account || account.is_treasury || account.account_number === '1050' || treasury.has(id)) {
      throw Error('Review the inventory asset account for recovered packaging before posting production materials.');
    }
    const existing = lines.find(line => line.account_id === id);
    if (existing) existing.debit = (journalCents(existing.debit) + cents) / 100;
    else lines.push({account_id:id, account_number:account.account_number, account_name:account.name, debit:cents / 100, credit:0, description:'Recovered packaging'});
  }
  return lines;
}
