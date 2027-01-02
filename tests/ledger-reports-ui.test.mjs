import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';
import {accountingReturnPath} from '../src/lib/accounting-review-path.js';
const require=createRequire(import.meta.url);
let compiled;
async function renderer(){
  if(compiled)return compiled;
  const output=await build({stdin:{contents:"import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Ledger from './src/views/GeneralLedger.jsx';import Trial from './src/views/TrialBalance.jsx';export const render=kind=>renderToStaticMarkup(React.createElement(kind==='ledger'?Ledger:Trial));",resolveDir:process.cwd(),loader:'jsx'},bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'ledger-report-ui',setup(b){
    b.onResolve({filter:/^react$/},a=>/(GeneralLedger|TrialBalance)\.jsx$/.test(a.importer)?{path:a.importer,namespace:'hooks'}:undefined);
    b.onLoad({filter:/.*/,namespace:'hooks'},({path:key})=>({contents:`import React from ${JSON.stringify(require.resolve('react'))};export default React;const key=${JSON.stringify(key)};export const useState=v=>globalThis.__ledgerUI.state(key,v),useEffect=(f,d)=>globalThis.__ledgerUI.effect(key,f,d),useMemo=f=>f();`,resolveDir:process.cwd()}));
    const mocks={
      '@/components/accounting/AccountingPeriodPicker':'export default p=>{globalThis.__ledgerUI.period=p;return null;};',
      '@/lib/localization':'export const useLocaleRender=()=>{};',
      '@/lib/business-date':"export const businessDate=()=> '2026-11-15';",
      '@/lib/field-pos':'export const readAll=(...args)=>globalThis.__ledgerUI.read(...args);',
      '@/api/erpClient':'export const erp={entities:{Account:"accounts",JournalEntry:"journals",JournalLine:"lines"}};',
      '@/lib/router':"import React from 'react';export const useNavigate=()=>()=>{};export const Link=({to,children,...p})=>React.createElement('a',{href:to,...p},children);export const useSearchParams=()=>{const r=globalThis.__ledgerUI;return [new URLSearchParams(r.search),fn=>{r.search=fn(new URLSearchParams(r.search)).toString();}];};",
      '@/hooks/usePhoneLayout':'export const usePhoneLayout=()=>!!globalThis.__ledgerUI.phone;',
      '@/hooks/useCurrentUser':'export const useCurrentUser=()=>globalThis.__ledgerUI.viewer||({role:"admin"});',
      '@/components/shared/PageHeader':"import React from 'react';export default p=>React.createElement('header',null,p.actions);",
      '@/components/shared/ReportExport':'export default p=>{globalThis.__ledgerUI.exportProps=p;return null;};',
      '@/components/ui/input':"import React from 'react';export const Input=p=>{globalThis.__ledgerUI.capture('input',p);return React.createElement('input',p);};",
      '@/components/ui/button':"import React from 'react';export const Button=({children,onClick,variant,...p})=>React.createElement('button',p,children);",
      '@/components/ui/select':"import React from 'react';export const Select=p=>{globalThis.__ledgerUI.select=p;return React.createElement('div',null,p.children);};const Box=({children})=>React.createElement('div',null,children);export const SelectContent=Box,SelectItem=Box,SelectTrigger=Box,SelectValue=()=>null;",
    };
    b.onResolve({filter:/^@\//},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));
  }}]});
  const module={exports:{}};new Function('require','module','exports',output.outputFiles[0].text)(require,module,module.exports);compiled=module.exports.render;return compiled;
}
const fixtures=()=>({
  accounts:[{id:'ap',account_number:'4010',name:'Supplier payable',account_type:'liability',normal_balance:'credit'},{id:'cost',account_number:'6100',name:'Operating expense',account_type:'expense',normal_balance:'debit'}],
  journals:[{id:'original',status:'reversed',entry_date:'2026-10-01',journal_number:'J-1',total_debit:300,total_credit:300},{id:'reversal',status:'posted',entry_date:'2026-11-01',journal_number:'J-2',reversal_of:'original',total_debit:300,total_credit:300}],
  lines:[{id:'a',journal_id:'original',account_id:'ap',credit:300,status:'reversed'},{id:'b',journal_id:'original',account_id:'cost',debit:300,status:'reversed'},{id:'c',journal_id:'reversal',account_id:'ap',debit:300,status:'posted'},{id:'d',journal_id:'reversal',account_id:'cost',credit:300,status:'posted'}],
});
function runtime(data){
  const r=hookRuntime();r.queries=[];r.read=async(name,query)=>{r.queries.push([name,query]);return data[name].filter(row=>!query.status||(query.status.$in||[query.status]).includes(row.status));};return r;
}
for(const kind of ['ledger','trial'])test(`${kind} loads dated reversal history, exports identical totals, and blocks invalid-date exports`,async()=>{
  const render=await renderer(),r=runtime(fixtures());globalThis.__ledgerUI=r;
  const draw=()=>{r.beforeRender();return render(kind);};
  try{
    draw();await r.flush();draw();assert.deepEqual(r.queries.find(([name])=>name==='journals')[1].status,{$in:['posted','reversed']});
    assert.equal(r.period.from,'2026-01-01');assert.equal(r.period.to,'2026-11-15');
    if(kind==='ledger'){r.select.onValueChange('ap');draw();}
    r.period.onChange({from:'2026-11-01',to:'2026-11-01'});draw();
    assert.equal(r.exportProps.disabled,false);
    const doc=r.exportProps.report,rows=doc.sections[0].rows;
    assert.deepEqual(doc.metadata.filter(([key])=>key==='From'||key==='To'),[['From','2026-11-01'],['To','2026-11-01']]);
    if(kind==='ledger'){assert.equal(rows[0].at(-1),300);assert.equal(rows[1][1],'J-2');assert.equal(doc.sections[0].totals[0].at(-1),0);}
    else {assert.deepEqual(rows.find(row=>row[0]==='4010').slice(2),[0,300,300,0,0,0]);}
    r.period.onChange({from:'2026-02-30',to:'2026-11-01'});const invalid=draw();assert.match(invalid,/valid date range/);assert.equal(r.exportProps.disabled,true);assert.doesNotMatch(invalid,/Total debits equal total credits/);
  }finally{r.cleanup();delete globalThis.__ledgerUI;}
});

test('a paginated-load mismatch cannot be displayed or exported as a balanced trial balance',async()=>{
  const data=fixtures();data.lines=data.lines.filter(l=>l.id!=='a');const render=await renderer(),r=runtime(data);globalThis.__ledgerUI=r;
  try{r.beforeRender();render('trial');await r.flush();r.beforeRender();const html=render('trial');assert.match(html,/incomplete or does not balance/);assert.doesNotMatch(html,/Total debits equal total credits/);assert.equal(r.exportProps.disabled,true);}
  finally{r.cleanup();delete globalThis.__ledgerUI;}
});

test('trial account, period, journal and return links preserve the same reviewed records',async()=>{
  const render=await renderer(),data=fixtures(),r=runtime(data);globalThis.__ledgerUI=r;
  const draw=kind=>{r.beforeRender();return render(kind);};
  const links=html=>[...html.matchAll(/href="([^"]+)"/g)].map(([,href])=>new URL(href.replaceAll('&amp;','&'),'https://test.invalid'));
  try{
    r.search='from=2026-11-01&to=2026-11-01';
    draw('trial');await r.flush();const trial=draw('trial');
    const ledger=links(trial).find(link=>link.pathname==='/accounting/ledger'&&link.searchParams.get('account')==='ap');
    assert.ok(ledger);assert.equal(ledger.searchParams.get('from'),'2026-11-01');assert.equal(ledger.searchParams.get('to'),'2026-11-01');
    r.phone=true;
    const phoneTrial=draw('trial');assert.match(phoneTrial,/<article/);assert.doesNotMatch(phoneTrial,/<table/);
    r.search=ledger.search;draw('ledger');await r.flush();const entries=draw('ledger');
    assert.match(entries,/<article/);assert.doesNotMatch(entries,/<table/);
    assert.equal(r.select.value,'ap');assert.equal(r.exportProps.report.sections[0].rows[0].at(-1),300);
    const journal=links(entries).find(link=>link.pathname==='/accounting/journals/reversal');
    assert.ok(journal);assert.doesNotMatch(entries,/href="\/accounting\/journals\/original/);
    const back=new URL(accountingReturnPath(journal.searchParams.get('returnTo')),'https://test.invalid');
    assert.equal(back.pathname,'/accounting/ledger');assert.equal(back.searchParams.get('account'),'ap');
    const trialBack=new URL(back.searchParams.get('returnTo'),'https://test.invalid');
    assert.equal(trialBack.pathname,'/accounting/trial-balance');assert.equal(trialBack.searchParams.get('to'),'2026-11-01');
    r.viewer={role:'production_manager'};assert.doesNotMatch(draw('ledger'),/href="\/accounting\/journals\//);
  }finally{r.cleanup();delete globalThis.__ledgerUI;}
});

test('review return destinations retain report filters and reject external or executable destinations',()=>{
  for(const target of ['//offsite.test','/accounting/../settings','/accounting/journals/new','https://offsite.test','/accounting\\evil','javascript:alert(1)']){
    assert.equal(accountingReturnPath(target),'/accounting?tab=journals');
  }
  const safe=new URL(accountingReturnPath('/accounting?tab=journals&q=rent&edit=1&source=manual'),'https://test.invalid');
  assert.equal(safe.searchParams.get('q'),'rent');assert.equal(safe.searchParams.get('source'),'manual');assert.equal(safe.searchParams.has('edit'),false);
  assert.equal(accountingReturnPath('/accounting/ledger?account=ap&returnTo=https%3A%2F%2Foffsite.test'),'/accounting/ledger?account=ap');
});
