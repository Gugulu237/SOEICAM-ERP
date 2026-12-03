import {readRecords} from './commercial-workspace.js';
import {recoveredPackagingChart, recoveredPackagingRule as ruleKey, inventoryAssetsNumber, recoveredPackagingNumber} from '../../lib/posting-rule-types.js';

const setupError = () => new Error('Review the Recovered Packaging posting rule and its Inventory Assets parent in Accounting before recording recovered packaging.');

// A concurrent first recovery can win the insert of the same system record.
// Retry the whole serializable posting so stock, journal and chart stay atomic.
async function provision(store, record) {
  try {
    return await store.create(record);
  } catch (error) {
    if (error.code !== '23505') throw error;
    throw Object.assign(new Error('The recovery account configuration changed. Retry the posting.', {cause:error}), {code:'40001'});
  }
}

export async function recoveredPackagingAccount(stores) {
  const [accounts, rules, treasury] = await Promise.all([
    readRecords(stores.Account),
    readRecords(stores.PostingRule, {rule_key:ruleKey}),
    readRecords(stores.TreasuryAccount),
  ]);
  const chart = recoveredPackagingChart(accounts, treasury);
  let {parent, account} = chart;
  if (!chart.valid || rules.length > 1 ||
      (rules.length && (!account || rules[0].is_active !== true || rules[0].account_id !== account.id))) {
    throw setupError();
  }
  const defaults = {account_type:'asset', subtype:'inventory', financial_statement:'balance_sheet',
    normal_balance:'debit', currency:'XAF', is_active:true, is_system:true, balance:0};
  if (!parent) {
    parent = await provision(stores.Account, {...defaults, id:'system-inventory-assets', account_number:inventoryAssetsNumber,
      name:'Inventory Assets', is_posting:false, allow_manual_journal:false});
  }
  if (!account) {
    account = await provision(stores.Account, {...defaults, id:'system-recovered-packaging', account_number:recoveredPackagingNumber,
      name:'Recovered Packaging', parent_id:parent.id, is_posting:true});
  }
  if (!rules.length) {
    await provision(stores.PostingRule, {id:'system-recovered-packaging-inventory-rule', rule_key:ruleKey,
      label:'Recovered Packaging', description:'Inventory value of usable packaging recovered from customer returns.',
      account_id:account.id, account_name:account.name, account_number:account.account_number, is_active:true});
  }
  return account;
}
