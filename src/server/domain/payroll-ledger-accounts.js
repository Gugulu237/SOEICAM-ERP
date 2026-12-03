import {readRecords} from './commercial-workspace.js';

const named = (row, names) => names.includes(String(row.name || '').trim().toLowerCase());
function matchAccount(accounts, number, names) {
  const matches = accounts.filter(row => row.account_number === number || named(row, names));
  if (matches.length > 1) throw Error('Reconcile duplicate '+number+' payroll accounts before posting.');
  return matches[0];
}
function validAccount(account, type, treasury, posting = true) {
  return account && account.is_active !== false && (!posting || account.is_posting !== false) &&
    account.account_type === type && account.normal_balance === (type === 'liability' ? 'credit' : 'debit') &&
    (!account.currency || account.currency === 'XAF') && !account.is_treasury &&
    account.account_number !== '1050' && !treasury.some(t => t.gl_account_id === account.id);
}
const setting = (id, number, name, type, posting) => ({
  id, account_number:number, name, account_type:type, normal_balance:type === 'liability' ? 'credit' : 'debit',
  currency:'XAF', financial_statement:'balance_sheet', is_posting:posting, is_active:true,
  is_system:true, is_control_account:posting, allow_manual_journal:false, balance:0,
});

// Keep the original salary liability ID so open historical payslips still settle
// against the same balance. Only its position and name in the chart are updated.
export function accruedSalariesPlan(accounts, treasury) {
  const parent = matchAccount(accounts, '2600', ['accrued expenses','charges à payer']);
  const existing = matchAccount(accounts, '4200', ['accrued salaries','salaires à payer','salaries payable','employee salaries payable']);
  if ((parent && !validAccount(parent, 'liability', treasury, false)) ||
      (existing && (!validAccount(existing, 'liability', treasury) || existing.id === parent?.id ||
        (existing.parent_id && existing.parent_id !== parent?.id)))) {
    throw Error('Review the Accrued Salaries liability and its Accrued Expenses parent before posting payroll.');
  }
  return {parent, existing, payable:existing || setting('system-accrued-salaries', '4200', 'Accrued Salaries', 'liability', true)};
}

export async function accruedSalariesAccount(stores, plan) {
  if (!plan) {
    const [accounts, treasury] = await Promise.all([readRecords(stores.Account), readRecords(stores.TreasuryAccount)]);
    plan = accruedSalariesPlan(accounts, treasury);
  }
  const parent = plan.parent || await stores.Account.create(setting('system-accrued-expenses', '2600', 'Accrued Expenses', 'liability', false));
  if (!plan.existing) return stores.Account.create({...plan.payable, parent_id:parent.id});
  if (plan.existing.parent_id === parent.id && plan.existing.name === 'Accrued Salaries') return plan.existing;
  return stores.Account.update(plan.existing.id, {name:'Accrued Salaries', parent_id:parent.id});
}

export const isEmployeeAdvanceAccount = row => !!row && (row.account_number === '1450' ||
  named(row, ['employee advances','employee receivables & advances','avances au personnel']));

export async function employeeAdvancesAccount(stores) {
  const [accounts, treasury] = await Promise.all([readRecords(stores.Account), readRecords(stores.TreasuryAccount)]);
  const matches = accounts.filter(isEmployeeAdvanceAccount);
  if (matches.length > 1 || (matches[0] && !validAccount(matches[0], 'asset', treasury))) {
    throw Error('Review the dedicated Employee Receivables & Advances asset before issuing employee funds.');
  }
  return matches[0] || stores.Account.create(setting('system-employee-advances', '1450', 'Employee Receivables & Advances', 'asset', true));
}
