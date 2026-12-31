import 'server-only';
import {database,transaction} from './db.js';
import {serviceEntities} from './entities.js';
import {runDuePrepayments} from './domain/recurring-prepayment-run.js';
import {runAutomaticExpenseAccruals} from './domain/recurring-expenses.js';

// Both accounting jobs share the same lock as interactive accruals and payments.
export function startRecurringPrepaymentWorker() {
  if(globalThis.__soeicamPrepaymentWorker || !process.env.DATABASE_URL || process.env.SOEICAM_BACKGROUND_JOBS==='disabled' || process.env.NEXT_PHASE==='phase-production-build')return;
  let busy=false;
  const jobs=[
    {name:'Monthly prepaid expense',run:runDuePrepayments,afterId:'',issues:new Map()},
    {name:'Monthly expense accrual',run:runAutomaticExpenseAccruals,afterId:'',issues:new Map()},
  ];
  const transact=work=>transaction(async()=>{
    await database().unsafe('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['recurring-expenses']);
    return work();
  });
  const tick=async()=>{
    if(busy)return;
    busy=true;
    try{
      for(const job of jobs){
        try{
          const result=await job.run(serviceEntities,transact,{afterId:job.afterId});
          job.afterId=result.afterId;
          const next=new Map();
          for(const issue of result.issues){
            const key=(issue.bill_id||issue.account_id)+'/'+(issue.period||'');
            if(job.issues.get(key)!==issue.message)console.warn(job.name+' needs review',issue);
            next.set(key,issue.message);
          }
          job.issues=next;
        }catch(error){console.error(job.name+' check failed',error.code||'database unavailable');}
      }
    }finally{busy=false;}
  };
  const timer=setInterval(tick,300000);
  timer.unref?.();
  globalThis.__soeicamPrepaymentWorker=timer;
  void tick();
}
