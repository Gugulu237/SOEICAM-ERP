import React, {useEffect, useState} from 'react';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {businessDate} from '@/lib/business-date';
import {invokeFieldOps, errorMessage} from '@/lib/field-ops';
import {ui, uiMessage} from '@/lib/i18n';

const fold = text => text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();

export default function CashierActivityHistory({register, date, refreshKey, preview, fallback, searchText, children}) {
  const {user, employee, principalRole, loading} = useCurrentUser();
  const [period, setPeriod] = useState(() => ({from:date.slice(0,8)+'01', to:date}));
  const [result, setResult] = useState(null), [retry, setRetry] = useState(0);
  const [limit, setLimit] = useState(50);
  const [search,setSearch] = useState('');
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

  if (preview && !searchText) return children(fallback);
  const terms = fold(search.trim()).split(/\s+/).filter(Boolean);
  const records = preview ? fallback : result?.key===key ? result.rows : [];
  const matches = searchText && terms.length ? (records||[]).filter(row=>{
    const text=fold(searchText(row));
    return terms.every(term=>text.includes(term));
  }) : records||[];
  return <div className="space-y-3">
    {!preview&&<AccountingPeriodPicker {...period} maxDate={businessDate()} onChange={range=>{setLimit(50);setPeriod(range);}}/>}
    {searchText&&<Input type="search" aria-label={ui('Search cash activity')} placeholder={ui('Search by memo, name or reference')}
      value={search} onChange={event=>{setSearch(event.target.value);setLimit(50);}}/>}
    {!preview&&(loading || !user?.id || result?.key!==key) ? <p role="status">{ui('Loading...')}</p>
      : !preview&&result.error ? <div role="alert">{uiMessage(result.error)} <Button type="button" variant="outline" onClick={()=>setRetry(n=>n+1)}>{ui('Retry')}</Button></div>
      : <>{searchText&&terms.length&&!matches.length ? <p role="status" className="py-3 text-sm text-muted-foreground">{ui('No matching cash transactions.')}</p> : children(matches.slice(0,limit))}
        {limit<matches.length && <Button type="button" variant="outline" onClick={()=>setLimit(n=>n+50)}>{ui('Load more')}</Button>}</>}
  </div>;
}
