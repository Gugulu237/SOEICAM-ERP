import {STOCK_COUNT_OFFSET_RULE,validStockCountOffsetAccount} from './inventory-adjustment-treatment.js';

export function postingRuleType(key){
 if(key==='supplier_prepayment')return {types:['asset'],normal:'debit'};
 if(/accum.*depreciation/.test(key))return {types:['asset'],normal:'credit'};
 if(/payable|liability/.test(key))return {types:['liability'],normal:'credit'};
 if(/revenue|sales_income/.test(key))return {types:['revenue','other_income'],normal:'credit'};
 if(/cogs|cost_of_goods/.test(key))return {types:['cogs'],normal:'debit'};
 if(/expense|depreciation/.test(key))return {types:['expense','other_expense'],normal:'debit'};
 if(/receivable|inventory|work_in_progress|wip|cash|bank/.test(key))return {types:['asset'],normal:'debit'};
 return null;
}
export function validPostingRuleAccount(account,key){
 if(key===STOCK_COUNT_OFFSET_RULE)return validStockCountOffsetAccount(account);
 const expected=postingRuleType(key);
 return !!account&&account.is_active!==false&&account.is_posting!==false&&(!account.currency||account.currency==='XAF')&&(key!=='supplier_prepayment'||!account.is_treasury&&account.account_number!=='1050')&&(!expected||expected.types.includes(account.account_type)&&account.normal_balance===expected.normal);
}

export const recoveredPackagingRule = 'recovered_packaging_inventory';
export const inventoryAssetsNumber = 'INVENTORY-ASSETS';
export const recoveredPackagingNumber = 'RECOVERED-PACKAGING';

// The rule editor and recovery postings must agree on the same dedicated child.
export function recoveredPackagingChart(accounts, treasury) {
  function matches(number, names) {
    return accounts.filter(row => row.account_number === number || names.includes(String(row.name || '').trim().toLowerCase()));
  }
  function inventoryAsset(row) {
    return row.account_type === 'asset' && row.normal_balance === 'debit' && row.is_active !== false &&
      (!row.currency || row.currency === 'XAF') && (!row.financial_statement || row.financial_statement === 'balance_sheet') &&
      !row.is_treasury && row.account_number !== '1050' && !treasury.some(till => till.gl_account_id === row.id);
  }
  const parents = matches(inventoryAssetsNumber, ['inventory assets', 'actifs de stocks']);
  const children = matches(recoveredPackagingNumber, ['recovered packaging', 'recycled packaging', 'emballages récupérés', 'emballages recyclés']);
  const parent = parents[0], account = children[0];
  const valid = parents.length <= 1 && children.length <= 1 && (!parent || inventoryAsset(parent)) &&
    (!account || (parent && account.parent_id === parent.id && account.id !== parent.id &&
      inventoryAsset(account) && !account.is_control_account && validPostingRuleAccount(account, recoveredPackagingRule)));
  return {parent, account, valid:Boolean(valid)};
}
