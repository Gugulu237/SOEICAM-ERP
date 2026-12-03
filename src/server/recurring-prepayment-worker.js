import 'server-only';
import {database,transaction} from './db.js';
import {serviceEntities} from './entities.js';
import {runDuePrepayments} from './domain/recurring-prepayment-run.js';

export function startRecurringPrepaymentWorker() {
  if(globalThis.__soeicamPrepaymentWorker || !process.env.DATABASE_URL || process.env.SOEICAM_BACKGROUND_JOBS==='disabled' || process.env.NEXT_PHASE==='phase-production-build')return;
  let busy=false, afterId='', previousIssues=new Map();
  const transact=work=>transaction(async()=>{
    await database().unsafe('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['recurring-expenses']);
    return work();
  });
  const tick=async()=>{
    if(busy)return;
    busy=true;
    try{
      const result=await runDuePrepayments(serviceEntities,transact,{afterId});
      afterId=result.afterId;
      for(const {bill_id,period,message} of result.issues){
        if(previousIssues.get(bill_id+'/'+(period||''))!==message)console.warn('Monthly prepaid expense needs review',{bill_id,period,message});
      }
      previousIssues=new Map(result.issues.map(issue=>[issue.bill_id+'/'+(issue.period||''),issue.message]));
    }catch(error){
      console.error('Monthly prepaid expense check failed',error.code||'database unavailable');
    }finally{busy=false;}
  };
  const timer=setInterval(tick,300000);
  timer.unref?.();
  globalThis.__soeicamPrepaymentWorker=timer;
  void tick();
}
