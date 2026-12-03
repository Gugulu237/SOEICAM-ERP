import React, {useState, useRef} from 'react';
import {ui, uiMessage} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {assetAction} from '@/lib/assets';
import {depreciationPlan, nextDepreciationMonth, monthEnd, monthIndex, flatDepreciationTerms, monthlyDepreciation, scheduleThrough, completedDepreciationMonth} from '@/lib/asset-schedule';
import {businessDate} from '@/lib/business-date';
import {formatAccountingXAF as formatXAF, formatDate} from '@/lib/formatters';
import {Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {AccountSelect} from './AssetDialog';
import DepreciationRateFields from './DepreciationRateFields';

export default function AssetPlanDialog({asset, accounts, onClose, onDone}) {
  useLocaleRender();
  let plan, nextMonth, dateError;
  try { nextMonth = nextDepreciationMonth(asset); } catch (cause) { dateError = cause.message; }
  try { plan = depreciationPlan(asset); } catch { /* Allow the rate and residual value to be corrected. */ }
  const remaining = plan ? Math.max(1,plan.months - (monthIndex(nextMonth) - monthIndex(plan.start))) : '';
  const storedRate = Number(plan?.annual_rate);
  const savedRate = plan ? (Number.isFinite(storedRate) && storedRate > 0 ? storedRate : 1200 / (Number(asset.useful_life_months) || plan.months)) : '';
  const displayedRate = savedRate === '' ? '' : Number(savedRate.toFixed(6));
  const [mode, setMode] = useState('rate'), [annualRate, setAnnualRate] = useState(displayedRate);
  const [months, setMonths] = useState(remaining), [salvage, setSalvage] = useState(asset.salvage_value || 0);
  const [automatic, setAutomatic] = useState(asset.automatic_depreciation?.enabled === true);
  const [fund, setFund] = useState(asset.replacement_fund_enabled !== false);
  const postingAccounts = accounts.filter(a => a.is_active !== false && a.is_posting !== false && (!a.currency || a.currency === 'XAF'));
  const expenseAccounts = postingAccounts.filter(a => ['expense','other_expense'].includes(a.account_type) && a.normal_balance === 'debit');
  const accumulatedAccounts = postingAccounts.filter(a => a.account_type === 'asset' && a.normal_balance === 'credit');
  const [expense, setExpense] = useState(() => expenseAccounts.find(a => a.id === asset.expense_account_id)?.id || '');
  const [accum, setAccum] = useState(() => accumulatedAccounts.find(a => a.id === asset.accum_dep_account_id)?.id || '');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const saving = useRef(false);
  const cost = Number(asset.acquisition_cost), accumulated = Number(asset.accumulated_depreciation || 0);
  const basis = cost - accumulated - Number(salvage);
  const changeSchedule = !plan || asset.depreciation_method !== 'straight_line' || mode !== 'rate' ||
    annualRate === '' || Number(annualRate) !== displayedRate || Number(salvage) !== Number(asset.salvage_value || 0);
  let terms, termsError;
  try { terms = flatDepreciationTerms({mode, months, annualRate, basis}); } catch (cause) { termsError = cause.message; }
  const blockingError = dateError || (!(cost > 0) && 'Review the asset acquisition cost in the register.') ||
    (Number(salvage) < 0 || salvage === '' ? 'Enter a valid non-negative residual value' : '') ||
    (changeSchedule && termsError) || (!expense || !accum ? 'Select both depreciation posting accounts.' : '');
  let pending = [], scheduleError;
  if (automatic && nextMonth && (!changeSchedule || terms)) {
    const projected = changeSchedule ? {...asset, status:basis > 0 ? 'active' : 'fully_depreciated', depreciation_method:'straight_line', salvage_value:Number(salvage),
      depreciation_plan:{start:nextMonth, ...terms, basis, opening:accumulated}} : asset;
    try { pending = scheduleThrough(projected,completedDepreciationMonth(businessDate())); } catch (cause) { scheduleError = cause.message; }
  }
  async function save() {
    if (saving.current || blockingError || scheduleError) return;
    saving.current = true; setBusy(true); setError('');
    try {
      await assetAction({action:'assetUpdatePlan', assetId:asset.id, revision:asset.asset_revision || 0, changeSchedule, months, rateMode:mode, annualRate,
        salvageValue:salvage, replacementFundEnabled:fund, automaticDepreciationEnabled:automatic, accumAccountId:accum, expenseAccountId:expense});
      onDone();
    } catch (cause) { setError(cause.message); }
    finally { saving.current = false; setBusy(false); }
  }
  return <Dialog open onOpenChange={open => !open && !busy && onClose()}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>{ui('Depreciation settings · ')}{asset.name}</DialogTitle></DialogHeader>
      <fieldset disabled={busy} className="space-y-4">
        <DepreciationRateFields remaining mode={mode} months={months} annualRate={annualRate} basis={basis}
          savedTerms={!changeSchedule ? {monthly_amount:monthlyDepreciation(asset), months:remaining, annual_rate:savedRate} : undefined}
          onChange={v => { if (v.mode) setMode(v.mode); if (v.months !== undefined) setMonths(v.months); if (v.annualRate !== undefined) setAnnualRate(v.annualRate); }} />
        {nextMonth && basis > 0 && <p className="text-sm">{ui('Next unposted charge: {0}',formatDate(monthEnd(nextMonth)))}</p>}
        <label className="flex items-center gap-3 rounded-md border p-3 text-sm font-medium"><input type="checkbox" checked={automatic} onChange={e => setAutomatic(e.target.checked)} />{ui('Post depreciation automatically each month')}</label>
        {automatic && pending.length > 0 && <p role="status" className="rounded bg-amber-50 p-3 text-sm text-amber-900">{ui('Enabling this schedule includes {0} unposted months, totaling {1}. Closed periods require review.',pending.length,formatXAF(pending.reduce((sum,row) => sum + row.amount,0)))}</p>}
        <div className="grid gap-3">
          <AccountSelect label={ui('Debit · Depreciation expense')} placeholder={ui('Select account')} accounts={expenseAccounts} value={expense} onChange={setExpense} />
          <AccountSelect label={ui('Credit · Accumulated depreciation')} placeholder={ui('Select account')} accounts={accumulatedAccounts} value={accum} onChange={setAccum} />
        </div>
        <details className="rounded-md border p-3 text-sm">
          <summary className="cursor-pointer font-medium">{ui('Residual value and replacement funding')}</summary>
          <div className="mt-3 space-y-3"><div><Label htmlFor="asset-salvage">{ui('Residual value (XAF)')}</Label><Input id="asset-salvage" type="number" min="0" max={Math.max(0,cost - accumulated)} value={salvage} onChange={e => setSalvage(e.target.value)} /></div>
            <label className="flex items-center gap-2"><input type="checkbox" checked={fund} onChange={e => setFund(e.target.checked)} />{ui('Track replacement funding for future charges')}</label>
          </div>
        </details>
      </fieldset>
      {(error || scheduleError || blockingError) && <p role="alert" className="text-sm text-red-700">{uiMessage(error || scheduleError || blockingError)}</p>}
      <DialogFooter><Button variant="outline" disabled={busy} onClick={onClose}>{ui('Cancel')}</Button><Button disabled={busy || !!blockingError || !!scheduleError} onClick={save}>{busy ? ui('Saving.') : ui('Save schedule')}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
