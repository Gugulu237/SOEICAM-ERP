import {canOpenFieldPath} from './permissions.js';
import {permitsWorkspace} from './workspace-navigation.js';

const reviewRoutes = new Set(['/accounting', '/accounting/statements', '/accounting/ledger', '/accounting/trial-balance', '/accounting/cash-flow']);
const reviewKeys = ['tab','from','to','account','q','status','source','order','comparison'];

// Review links carry filters only. Action flags, external URLs and other routes
// must never become destinations for a journal's Return button.
export function accountingReturnPath(value, fallback='/accounting?tab=journals', depth=0) {
  if (typeof value!=='string' || value.length>4000 || !value.startsWith('/accounting') || value.includes('\\') || value.includes('#') || Array.from(value).some(char=>char.charCodeAt(0)<32)) return fallback;
  const index=value.indexOf('?'), path=index<0?value:value.slice(0,index);
  if (!reviewRoutes.has(path)) return fallback;
  const input=new URLSearchParams(index<0?'':value.slice(index+1)), safe=new URLSearchParams();
  for(const key of reviewKeys){
    const field=input.get(key);
    if(field) safe.set(key,field);
  }
  if(input.get('review')==='audit') safe.set('review','audit');
  if(path==='/accounting/ledger' && depth===0 && input.has('returnTo')){
    const parent=accountingReturnPath(input.get('returnTo'),'',depth+1);
    if(parent) safe.set('returnTo',parent);
  }
  return path+(safe.size?'?'+safe:'');
}

export function datedAccountingPath(path,{from,to},extraParams={}) {
  const query=new URLSearchParams();
  for (const [key,value] of Object.entries({...extraParams,from,to})) if(value) query.set(key,value);
  return path+(query.size?'?'+query:'');
}

export function accountingReportOrigin(params,period,principalRole) {
  const audit=principalRole==='admin' && params.get('review')==='audit';
  return {
    review:audit?'audit':undefined,
    path:datedAccountingPath(audit?'/accounting/audit-review':'/accounting',period),
    label:audit?'Audit review':'Accounting',
  };
}

export function journalReviewPath(id,returnTo) {
  return '/accounting/journals/'+encodeURIComponent(id)+'?'+new URLSearchParams({returnTo:accountingReturnPath(returnTo)});
}

export function canReviewJournal({role,principalRole,isAdmin,allowedModules,employee}) {
  const path='/accounting/journals/entry';
  return canOpenFieldPath(role||(isAdmin?'admin':principalRole),path,allowedModules,employee) && permitsWorkspace(path,allowedModules);
}
