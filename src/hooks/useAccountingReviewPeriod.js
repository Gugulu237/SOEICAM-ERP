import {useSearchParams} from '@/lib/router';
import {businessDate} from '@/lib/business-date';
import {accountingPeriodRange} from '@/lib/accounting-period';

export function useAccountingReviewPeriod({validateStatementLink=false}={}){
  const [params,setParams]=useSearchParams();
  const today=businessDate();
  const yearToDate={from:today.slice(0,4)+'-01-01',to:today};
  const linked={from:params.get('from')||'',to:params.get('to')||''};
  const period=validateStatementLink
    ? accountingPeriodRange({mode:'custom',...linked},{maxDate:today})||yearToDate
    : params.has('from')||params.has('to') ? linked : yearToDate;
  function update(fields,options={}){
    setParams(query=>{
      for(const [key,value] of Object.entries(fields)) {
        if(value) query.set(key,value);
        else query.delete(key);
      }
      return query;
    },{replace:true,preventScrollReset:true,...options});
  }
  return {params,period,update};
}
