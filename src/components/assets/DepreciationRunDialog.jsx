import React, { useEffect, useRef, useState } from 'react';
import { ui, uiMessage } from '@/lib/i18n';
import { useLocaleRender } from '@/lib/localization';
import { assetAction, runDepreciation } from '@/lib/assets';
import { completedDepreciationMonth, monthEnd, nextDepreciationMonth } from '@/lib/asset-schedule';
import { formatAccountingXAF as formatXAF, formatDate } from '@/lib/formatters';
import { businessDate } from '@/lib/business-date';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import AssetPlanDialog from './AssetPlanDialog';
import AccountAssetDialog from '@/components/accounting/AccountAssetDialog';

export default function DepreciationRunDialog({ assets, accounts, reconciliation, onPlanSaved, onClose, onDone }) {
  useLocaleRender();
  const { toast } = useToast();
  const active = assets.filter(asset => asset.status === 'active');
  const availableCosts = reconciliation?.rows?.filter(row => row.kind === 'gross_cost' && row.can_review_registration && row.unassigned_value > 0) || [];
  const [selection, setSelection] = useState(() => active.length === 1 && !availableCosts.length ? active[0].id : '');
  const selected = active.find(asset => asset.id === selection);
  const nextCharge = selected && nextChargeDate(selected);
  const [accountToRegister, setAccountToRegister] = useState(null);
  const [editing, setEditing] = useState(false);
  const latestMonth = completedDepreciationMonth(businessDate());
  const [month, setMonth] = useState(latestMonth);
  const [preview, setPreview] = useState(null), [error, setError] = useState('');
  const [loading, setLoading] = useState(false), [running, setRunning] = useState(false);
  const posting = useRef(false);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const ready = Boolean(month && (selected || selection === '*' && active.length));
  const snapshot = preview?.key === requestKey ? preview.value : null;

  useEffect(() => {
    if (!ready || editing || accountToRegister) return;
    let current = true;
    setLoading(true);
    setError('');
    assetAction({ action:'assetDepreciationPreview', month, ...(selection === '*' ? {} : {assetId:selection}) })
      .then(value => { if (current) setPreview({ key:requestKey, value }); })
      .catch(cause => { if (current) setError(cause.message); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [ready, month, selection, requestKey, editing, accountToRegister]);

  function refresh() {
    setPreview(null);
    setError('');
    setRequestKey(crypto.randomUUID());
  }
  const canPost = ready && !running && !loading && snapshot?.rows?.length > 0 && !snapshot.issues?.length;
  async function run() {
    if (!canPost || posting.current) return;
    posting.current = true;
    setRunning(true);
    setError('');
    try {
      const result = await runDepreciation({ month, ...(selected && {assetId:selected.id}), previewToken:snapshot.token, requestKey });
      toast({ title:ui('Depreciation posted'), description:ui('{0} entries · {1}', result.posted, formatXAF(result.total)) });
      onDone();
    } catch (cause) { setError(cause.message); }
    finally { posting.current = false; setRunning(false); }
  }

  if (accountToRegister) return <AccountAssetDialog account={accountToRegister} initialAdding onClose={() => setAccountToRegister(null)} onRegistered={asset => {
    setAccountToRegister(null); setSelection(asset.id); refresh(); onPlanSaved();
  }} />;
  if (editing && selected) return <AssetPlanDialog asset={selected} accounts={accounts} onClose={() => setEditing(false)} onDone={() => {
    refresh(); setEditing(false); onPlanSaved();
  }} />;

  return <Dialog open onOpenChange={open => !open && !running && onClose()}>
    <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
      <DialogHeader><DialogTitle>{ui('Monthly depreciation')}</DialogTitle></DialogHeader>
      <div className="space-y-1">
        <Label htmlFor="depreciation-asset">{ui('Asset')}</Label>
        <select id="depreciation-asset" value={selection} disabled={running} className="h-11 w-full rounded-md border bg-background px-3 text-sm" onChange={e => {
          const cost = availableCosts.find(row => 'account:' + row.account.id === e.target.value);
          if (cost) setAccountToRegister(cost.account);
          else setSelection(e.target.value);
          refresh();
        }}>
          <option value="">{ui('Select an asset')}</option>
          {active.length > 0 && <optgroup label={ui('Asset Register')}>{active.map(asset => <option value={asset.id} key={asset.id}>{asset.name}{asset.asset_number ? ' · ' + asset.asset_number : ''}</option>)}</optgroup>}
          {availableCosts.length > 0 && <optgroup label={ui('Recorded costs awaiting a schedule')}>{availableCosts.map(({account,unassigned_value}) => <option value={'account:' + account.id} key={account.id}>{account.account_number} · {account.name} · {formatXAF(unassigned_value)}</option>)}</optgroup>}
          {active.length > 1 && <option value="*">{ui('All active assets')}</option>}
        </select>
        {!active.length && !availableCosts.length && <p className="text-sm text-muted-foreground">{ui('No active assets in the register.')}</p>}
        {reconciliation?.error && <p role="alert" className="text-sm text-amber-800">{uiMessage(reconciliation.error)}</p>}
      </div>
      {selected && <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted p-3">
        <span className="text-sm">{ui('Monthly posting')} · <strong>{ui(selected.automatic_depreciation?.enabled ? 'Automatic' : 'Manual')}</strong></span>
        <Button variant="outline" disabled={running} onClick={() => setEditing(true)}>{ui('Configure depreciation')}</Button>
      </div>}
      {selection && <div className="space-y-1"><Label htmlFor="depreciation-month">{ui('Through completed month')}</Label>
        <Input id="depreciation-month" type="month" max={latestMonth} disabled={running} value={month} onChange={e => { setMonth(e.target.value); refresh(); }} />
      </div>}
      {error && <p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}
      {ready && loading && <p role="status">{ui('Calculating the current schedule.')}</p>}
      {snapshot && <>
        {snapshot.issues?.length > 0 && <div role="alert" className="space-y-1 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          {snapshot.issues.map(issue => <p key={issue}>{uiMessage(issue)}</p>)}
        </div>}
        {snapshot.rows.length > 0 ? <>
          <div className="max-h-56 divide-y overflow-auto rounded-md border">{snapshot.rows.map(row => <div key={row.asset_id+row.month} className="flex justify-between gap-3 p-3 text-sm">
            <span>{row.asset_name}<span className="block text-xs text-muted-foreground">{row.month}</span></span><strong>{formatXAF(row.amount)}</strong>
          </div>)}</div>
          <p className="flex justify-between font-semibold"><span>{ui('Total expense')}</span><span>{formatXAF(snapshot.total)}</span></p>
        </> : !snapshot.issues?.length && <div className="rounded-md bg-muted p-3 text-sm"><p>{ui('No charges due for this period.')}</p>
          {selected?.last_depreciation_date && <p>{ui('Last posted: {0}',formatDate(selected.last_depreciation_date))}</p>}
          {nextCharge && <p>{ui('Next unposted charge: {0}',nextCharge)}</p>}
        </div>}
      </>}
      <DialogFooter className="gap-2">
        <Button variant="outline" disabled={running} onClick={onClose}>{ui('Close')}</Button>
        {ready && <Button variant="outline" disabled={running || loading} onClick={refresh}>{ui('Refresh preview')}</Button>}
        <Button disabled={!canPost} onClick={run}>{running ? ui('Posting.') : ui('Post depreciation')}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function nextChargeDate(asset) {
  if (asset.depreciation_method !== 'straight_line') return '';
  try { return formatDate(monthEnd(nextDepreciationMonth(asset))); }
  catch { return ''; }
}
