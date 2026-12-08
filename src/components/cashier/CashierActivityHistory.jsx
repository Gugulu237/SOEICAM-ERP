import React, {useEffect, useState} from 'react';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {Button} from '@/components/ui/button';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {businessDate} from '@/lib/business-date';
import {invokeFieldOps, errorMessage} from '@/lib/field-ops';
import {ui, uiMessage} from '@/lib/i18n';

export default function CashierActivityHistory({register, date, refreshKey, preview, fallback, children}) {
  const {user, employee, principalRole, loading} = useCurrentUser();
  const [period, setPeriod] = useState(() => ({from:date.slice(0,8)+'01', to:date}));
  const [result, setResult] = useState(null), [retry, setRetry] = useState(0);
  const [limit, setLimit] = useState(50);
  const key = [user?.id,employee?.id,employee?.assigned_role,principalRole,register,period.from,period.to,refreshKey,retry].join('|');
  useEffect(() => {
    if (preview || loading || !user?.id) return;
    let active = true;
    invokeFieldOps({action:'cashierWorkspace', view:'activityHistory', register, ...period})
      .then(({data}) => {
        if (!Array.isArray(data?.rows) || data.from!==period.from || data.to!==period.to) throw Error(data?.error || 'The records could not be loaded. Please retry.');
        if (active) setResult({key, rows:data.rows});
      })
      .catch(error => {if (active) setResult({key, error:errorMessage(error)});});
    return () => {active=false;};
  }, [preview, loading, user?.id, key, period, register]);

  if (preview) return children(fallback);
  return <div className="space-y-3">
    <AccountingPeriodPicker {...period} maxDate={businessDate()} onChange={range=>{setLimit(50);setPeriod(range);}}/>
    {loading || !user?.id || result?.key!==key ? <p role="status">{ui('Loading...')}</p>
      : result.error ? <div role="alert">{uiMessage(result.error)} <Button type="button" variant="outline" onClick={()=>setRetry(n=>n+1)}>{ui('Retry')}</Button></div>
      : <>{children(result.rows.slice(0,limit))}
        {limit<result.rows.length && <Button type="button" variant="outline" onClick={()=>setLimit(n=>n+50)}>{ui('Load more')}</Button>}</>}
  </div>;
}
