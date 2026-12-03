import {businessDate} from '../../lib/business-date.js';
import {readRecords} from './commercial-workspace.js';
import {prepaidOccurrences,recognizeApprovedPrepaidMonth} from './recurring-prepayments.js';

// Each installment posts in its own transaction. A locked period on one policy
// must not hold up the other policies or turn a retry into a second expense.
export async function runDuePrepayments(stores, transact, {today=businessDate(), afterId='', limit=100}={}) {
  const bills=await readRecords(stores.Bill,{accounting_source:'recurring_expense',recurring_prepaid:true,status:'paid',recurring_prepaid_complete:false});
  const due=[], issues=[];
  for(const bill of bills){
    try{
      for(const row of prepaidOccurrences([bill],today))
        if(row.status==='prepaid_pending')due.push({key:bill.id+'/'+row.period,row});
    }catch{
      issues.push({bill_id:bill.id,message:'Review the saved prepaid coverage terms.'});
    }
  }
  due.sort((a,b)=>a.key.localeCompare(b.key));
  const start=due.findIndex(item=>item.key.localeCompare(afterId)>0);
  const ordered=start>0?[...due.slice(start),...due.slice(0,start)]:due;
  const batch=ordered.slice(0,limit);
  let posted=0;
  for(const {row} of batch){
    try{
      const result=await transact(()=>recognizeApprovedPrepaidMonth(stores,{billId:row.bill_id,accountId:row.account_id,period:row.period,token:row.token},{today}));
      if(!result.reused)posted++;
    }catch(error){
      issues.push({bill_id:row.bill_id,period:row.period,message:error.code?'Review the prepaid expense journal or accounting period.':error.message});
    }
  }
  return {posted,issues,afterId:batch.length&&batch.length<ordered.length?batch.at(-1).key:''};
}
