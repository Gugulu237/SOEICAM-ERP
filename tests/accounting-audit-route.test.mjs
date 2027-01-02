import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {accountingReportOrigin, accountingReturnPath, journalReviewPath} from '../src/lib/accounting-review-path.js';
import {canOpenFieldPath} from '../src/lib/permissions.js';

const require=createRequire(import.meta.url);
const auditPath='/accounting/audit-review';

async function buildRoute(){
  const {outputFiles}=await build({
    entryPoints:['src/app/(erp)/accounting/audit-review/page.jsx'],
    bundle:true,platform:'node',format:'cjs',jsx:'automatic',packages:'external',write:false,
    plugins:[{name:'isolated-session',setup(build){
      const mocks={
        '@/server/auth':'export const authenticateRequest=()=>globalThis.auditPageAuthenticate();',
        '@/views/AccountingAuditReview':'export default function AuditDirectory(){}',
        'next/navigation':'export const redirect=path=>{throw Error("redirect "+path);};',
      };
      build.onResolve({filter:/^(?:@\/server\/auth|@\/views\/AccountingAuditReview|next\/navigation)$/},
        args=>({path:args.path,namespace:'fixture'}));
      build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path]}));
    }}],
  });
  const module={exports:{}};
  new Function('require','module','exports',outputFiles[0].text)(require,module,module.exports);
  return async authenticate=>{
    globalThis.auditPageAuthenticate=authenticate;
    try{return await module.exports.default();}
    finally{delete globalThis.auditPageAuthenticate;}
  };
}

test('the Audit review page checks native administrator, active session and accounting grant on the server',async()=>{
  const renderRoute=await buildRoute();
  const context={user:{role:'admin'},role:'admin',roleCatalogue:{roles:{admin:{modules:['accounting']}}}};
  assert.equal((await renderRoute(()=>context)).type.name,'AuditDirectory');
  await assert.rejects(()=>renderRoute(()=>({...context,user:{role:'user'},employee:{role:'warehouse_manager',status:'active',full_access_modules:['accounting']}})),/redirect \/accounting$/);
  await assert.rejects(()=>renderRoute(()=>({...context,employee:{status:'inactive'}})),/redirect \/$/);
  await assert.rejects(()=>renderRoute(()=>({...context,roleCatalogue:{roles:{admin:{modules:[]}}}})),/redirect \/$/);
  await assert.rejects(()=>renderRoute(()=>{throw Object.assign(Error('Sign in'),{status:401});}),/redirect \/login$/);
  await assert.rejects(()=>renderRoute(()=>{throw Error('Database unavailable');}),/Database unavailable/);
});

test('accounting-module grants keep reports accessible and do not grant Audit review',()=>{
  assert.equal(canOpenFieldPath('warehouse_manager','/accounting/ledger',['accounting']),true);
  for(const role of ['warehouse_manager','production_manager','cashier','employee']){
    assert.equal(canOpenFieldPath(role,auditPath+'/?from=2026-11-01',['accounting']),false);
    assert.equal(canOpenFieldPath('admin',auditPath,['accounting'],{},role),false);
  }
  assert.equal(canOpenFieldPath('admin',auditPath,['accounting'],{},'admin'),true);
});

test('return to the dated audit workspace survives a journal drilldown only with the known audit flag',()=>{
  const period={from:'2026-11-01',to:'2026-11-30'};
  const review=new URLSearchParams('review=audit');
  assert.equal(accountingReportOrigin(review,period,'admin').path,auditPath+'?from=2026-11-01&to=2026-11-30');
  assert.equal(accountingReportOrigin(review,period,'warehouse_manager').path,'/accounting?from=2026-11-01&to=2026-11-30');
  const trial='/accounting/trial-balance?from=2026-11-01&to=2026-11-30&review=audit';
  const ledger='/accounting/ledger?account=bank&'+new URLSearchParams({returnTo:trial});
  const journal=new URL(journalReviewPath('J1',ledger),'https://example.test');
  assert.equal(new URL(journal.searchParams.get('returnTo'),journal.origin).searchParams.get('returnTo'),trial);
  assert.equal(accountingReturnPath('/accounting?tab=journals&review=audit&edit=1'),'/accounting?tab=journals&review=audit');
  assert.equal(accountingReturnPath('/accounting?tab=journals&review=https://elsewhere.invalid'),'/accounting?tab=journals');
});
