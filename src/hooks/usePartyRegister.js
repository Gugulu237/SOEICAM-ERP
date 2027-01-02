import { useSearchParams } from '@/lib/router';
import { accountingPeriodRange } from '@/lib/accounting-period';
import { businessDate } from '@/lib/business-date';

// Dates and list filters travel with the URL, including a return from a document.
export function usePartyRegister(registerTab) {
  const [params,setParams] = useSearchParams();
  const tab = ['aging','statement'].includes(params.get('tab')) ? params.get('tab') : registerTab;
  const filter = ['open','overdue'].includes(params.get('balance')) ? params.get('balance') : 'all';
  const period = accountingPeriodRange({mode:'custom',from:params.get('from')||'',to:params.get('to')||''},
    {allowOpenEnded:true}) || {from:'',to:''};
  const date = params.get('dueAsOf');
  const dueAsOf = accountingPeriodRange({mode:'custom',from:date,to:date})?.to || businessDate();

  function update(changes) {
    setParams(query=>{
      for(const [key,value] of Object.entries(changes)){
        if(value) query.set(key,value);
        else query.delete(key);
      }
      return query;
    }, {replace:true,preventScrollReset:true});
  }

  return {tab, filter, period, dueAsOf,
    setPeriod:range=>update({from:range.from,to:range.to}),
    setTab:value=>update({tab:value===registerTab?'':value,balance:''}),
    selectBalance:value=>update({tab:'',balance:value==='all'?'':value})};
}
