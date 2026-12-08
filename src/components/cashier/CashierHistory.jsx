import React, {useState} from 'react';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {Button} from '@/components/ui/button';
import {isInDateRange} from '@/lib/accounting-period';
import {ui} from '@/lib/i18n';

export default function CashierHistory({rows, dateField, children}) {
  const [period,setPeriod]=useState({from:'',to:''});
  const [limit,setLimit]=useState(50);
  const matches=rows.filter(row=>isInDateRange(row[dateField] || row.created_date, period));
  function changePeriod(range) {
    setPeriod(range);
    setLimit(50);
  }
  return <div className="space-y-3">
    <AccountingPeriodPicker {...period} allowOpen onChange={changePeriod}/>
    {children(matches.slice(0,limit))}
    {matches.length>limit && <Button variant="outline" onClick={()=>setLimit(value=>value+50)}>{ui('Load more')}</Button>}
  </div>;
}
