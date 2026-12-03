import {readRecords} from './commercial-workspace.js';

const normalized=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
const names=new Set(['prepaid expenses','prepaid expense','charges constatees d’avance','charges constatees d\'avance','charges payees d’avance','charges payees d\'avance']);

export function isPrepaidAsset(account,treasuryIds=new Set()){
  if(!account||account.account_type!=='asset'||account.normal_balance!=='debit'||account.is_active===false||
      account.is_posting===false||account.is_control_account||account.is_treasury||treasuryIds.has(account.id)||
      account.currency&&account.currency!=='XAF')return false;
  return names.has(normalized(account.name))||['prepaid_expense','prepaid_expenses'].includes(account.subtype)||
    /^476\d*$/.test(String(account.account_number||''));
}

export async function resolvePrepaidAsset(stores,id){
  const [accounts,treasuries]=await Promise.all([readRecords(stores.Account),readRecords(stores.TreasuryAccount)]);
  const cashIds=new Set(treasuries.map(t=>t.gl_account_id));
  if(id){
    const account=accounts.find(a=>a.id===id);
    if(!isPrepaidAsset(account,cashIds))throw Error('Choose an active debit-normal Prepaid Expenses asset account.');
    return account;
  }
  const candidates=accounts.filter(a=>isPrepaidAsset(a,cashIds));
  if(candidates.length===1)return candidates[0];
  if(candidates.length>1)throw Error('Choose the Prepaid Expenses asset account to use for this coverage.');
  if(accounts.some(a=>names.has(normalized(a.name))||['1400','PREPAID-EXPENSES'].includes(a.account_number)))throw Error('Review the existing Prepaid Expenses asset in the chart of accounts before recording this payment.');
  return stores.Account.create({id:'system-prepaid-expenses',account_number:'PREPAID-EXPENSES',name:'Prepaid Expenses',
    account_type:'asset',subtype:'prepaid_expenses',normal_balance:'debit',financial_statement:'balance_sheet',
    currency:'XAF',is_posting:true,is_active:true,is_control_account:false,is_treasury:false,is_system:true,balance:0});
}
