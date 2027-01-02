import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {PGlite} from '@electric-sql/pglite';
import {whereClause} from '../src/server/query.js';
import {hookRuntime} from './helpers/commercial-ui.mjs';
const require=createRequire(import.meta.url);
async function compiled(){
 const output=await build({stdin:{contents:"import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Register from './src/components/accounting/JournalRegister.jsx';import Feed from './src/components/accounting/JournalActivityFeed.jsx';export const renderFeed=props=>renderToStaticMarkup(React.createElement(Feed,props));export * from './src/lib/journal-register.js';export const render=props=>renderToStaticMarkup(React.createElement(Register,props));",resolveDir:process.cwd(),loader:'jsx'},bundle:true,format:'cjs',platform:'node',write:false,plugins:[{name:'register',setup(b){
 b.onResolve({filter:/^react$/},a=>/(JournalRegister|JournalActivityFeed|AccountingIntegrityCheck)\.jsx$/.test(a.importer)?{path:a.importer,namespace:'hooks'}:undefined);
 b.onLoad({filter:/.*/,namespace:'hooks'},a=>({contents:'import React from '+JSON.stringify(require.resolve('react'))+';const key='+JSON.stringify(a.path)+';export default React;export const useState=v=>globalThis.__register.state(key,v),useRef=v=>globalThis.__register.ref(key,v),useMemo=(fn,deps)=>{const ref=useRef({});if(!ref.current.deps||deps.some((v,i)=>v!==ref.current.deps[i]))ref.current={deps,value:fn()};return ref.current.value;},useEffect=(fn,d)=>globalThis.__register.effect(key,fn,d);',resolveDir:process.cwd()}));
 const mocks={
 '@/hooks/usePhoneLayout':'export const usePhoneLayout=()=>Boolean(globalThis.__register.phone);',
 '@/api/erpClient':'export const invalidateERPReads=()=>{};export const erp=new Proxy({},{get:(_,key)=>globalThis.__register.client[key]});',
 '@/hooks/useCurrentUser':'export const useCurrentUser=()=>({user:{id:"gm"},isAdmin:true,role:"admin"});',
 '@/lib/router':'import React from "react";export const useNavigate=()=>p=>globalThis.__register.navigation.push(p),useSearchParams=()=>[new URLSearchParams(globalThis.__register.query),globalThis.__register.setQuery],Link=({to,children})=>React.createElement("a",{href:to},children);',
 '@/components/ui/use-toast':'export const useToast=()=>({toast:v=>globalThis.__register.notifications.push(v)});',
 '@/components/ui/button':'import React from "react";export const Button=({children,...p})=>{globalThis.__register.capture("button",p,children);return React.createElement("button",p,children);};',
 '@/components/shared/ReportExport':'export default ()=>null;',
 '@/components/ui/select':'import React from "react";export const Select=({children})=>React.createElement("div",null,children),SelectContent=Select,SelectTrigger=Select,SelectValue=()=>null,SelectItem=({children,value})=>React.createElement("span",{"data-value":value},children);'
 };
 b.onResolve({filter:new RegExp('^@/')},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));
 }}]});const m={exports:{}};new Function('require','module','exports',output.outputFiles[0].text)(require,m,m.exports);return m.exports;
}
const journal={id:'journal',journal_number:'JV-API',entry_date:'2026-10-01',description:'Verified entry',source_module:'manual',status:'posted',total_debit:100.01,total_credit:100.01};
function runtime(){const r=hookRuntime();r.requests=[];r.query='tab=journals';r.setQuery=next=>{r.query=next(new URLSearchParams(r.query)).toString();};r.client={entities:{
 JournalEntry:{
 aggregate:async options=>{r.requests.push(options);return options.groupBy==='source_module'?{rows:[{source_module:'manual',count:1},{source_module:'opening_balances',count:1},{source_module:null,count:1}]}:{rows:[{status:'posted',count:2,sum_total_debit:'200.02',sum_total_credit:'200.02'},{status:'draft',count:1,sum_total_debit:'50',sum_total_credit:'0'}]};},
 filter:async()=>({items:[journal],has_more:false,next_cursor:null}),
 list:async()=>assert.fail('Unsupported distinct list must not be used')
 },
 AuditLog:{filter:async()=>({items:[{id:'event',action:'post_journal',description:'Recorded entry',entity_type:'JournalEntry',entity_id:'journal',audit_source:'server_verified'}],has_more:false})}
 },functions:{invoke:async()=>({data:{balances:{cash:{debit:100.01,credit:0},capital:{debit:0,credit:100}}}})}};return r;}
test('Accounting journal register renders actual paginated API shapes and typed source groups without a refresh fallback',async()=>{
 const ui=await compiled(),r=runtime();globalThis.__register=r;const draw=()=>{r.beforeRender();return ui.render();};
 try{draw();await r.flush();const html=draw();assert.match(html,/JV-API/);assert.match(html,/Verified entry/);assert.match(html,/manual/);assert.match(html,/opening balances/);assert.match(html,/0.01 FCFA/);assert.match(html,/Out by/);assert.match(html,/Recorded entry/);assert.ok(r.requests.some(v=>v.groupBy==='source_module'));assert.deepEqual(await ui.loadJournalSources(),['manual','opening_balances']);
 const report=await ui.loadJournalReport({});assert.equal(report.debit,200.02);assert.equal(report.credit,200.02);assert.equal(report.total,3);
 }finally{r.cleanup();delete globalThis.__register;}
});
test('source and activity failures stay inside the journal view and recover through retry',async()=>{
 const ui=await compiled(),r=runtime(),aggregate=r.client.entities.JournalEntry.aggregate;let fail=true;
 r.client.entities.JournalEntry.aggregate=async o=>{if(fail&&o.groupBy==='source_module')throw Error('Source options unavailable');return aggregate(o);};
 r.client.entities.AuditLog.filter=async()=>{if(fail)throw Error('Activity unavailable');return {items:[],has_more:false};};globalThis.__register=r;
 const draw=()=>{r.beforeRender();return ui.render();};
 try{draw();await r.flush();assert.match(draw(),/Source options unavailable/);assert.match(draw(),/Activity unavailable/);assert.match(draw(),/JV-API/);fail=false;r.buttons.find(b=>b.label==='Retry journal loading').onClick();r.buttons.find(b=>b.label==='Retry activity').onClick();draw();await r.flush();const html=draw();assert.doesNotMatch(html,/Source options unavailable|Activity unavailable/);assert.match(html,/JV-API/);}finally{r.cleanup();delete globalThis.__register;}
});
test('CSV journal export treats descriptive formula text as text rather than executable spreadsheet input',async()=>{
 const ui=await compiled(),r=runtime(),oldDocument=globalThis.document,oldCreate=URL.createObjectURL,oldRevoke=URL.revokeObjectURL;let blob;
 r.client.entities.JournalEntry.filter=async()=>({items:[{...journal,description:'=HYPERLINK("https://example.test")'}],has_more:false});globalThis.__register=r;
 globalThis.document={createElement:()=>({click(){}})};URL.createObjectURL=b=>{blob=b;return 'blob:fixture';};URL.revokeObjectURL=()=>{};
 try{assert.equal(await ui.exportJournalsCsv({}),1);const csv=await blob.text();assert.match(csv,/'=HYPERLINK/);assert.match(csv,/100.01/);}finally{globalThis.document=oldDocument;URL.createObjectURL=oldCreate;URL.revokeObjectURL=oldRevoke;r.cleanup();delete globalThis.__register;}
});

test('integrity findings link every repeated source journal without hiding posted amounts',async()=>{
 const ui=await compiled(),r=runtime(),oldFetch=globalThis.fetch;globalThis.__register=r;
 const draw=()=>{r.beforeRender();return ui.render();};
 globalThis.fetch=async()=>Response.json({issue_count:1,counts:{duplicate_source_journal:1},issues:[{code:'duplicate_source_journal',reference:'sales / Invoice / invoice-a'}],duplicate_source_journals:[{source_module:'sales',source_document_type:'Invoice',source_document_id:'invoice-a',journal_count:2,journals:[{id:'first',journal_number:'JV-FIRST',date:'2026-11-01',status:'posted'},{id:'second',journal_number:'JV-SECOND',date:'2026-11-02',status:'reversed'}]}]});
 try{
  draw();await r.flush();draw();await r.buttons.find(button=>button.label==='Check accounting').onClick();
  const html=draw();assert.match(html,/Several posted journals use the same source document/);assert.match(html,/Review repeated source postings/);assert.match(html,/href="\/accounting\/journals\/first\?returnTo=%2Faccounting%3Ftab%3Djournals"/);assert.match(html,/href="\/accounting\/journals\/second\?returnTo=%2Faccounting%3Ftab%3Djournals"/);assert.match(html,/All posted amounts remain included/);assert.match(html,/No records were changed/);
 }finally{globalThis.fetch=oldFetch;r.cleanup();delete globalThis.__register;}
});

test('journal activity applies the selected Cameroon dates to each cursor page',async()=>{
 const ui=await compiled(),r=runtime(),calls=[];
 globalThis.__register=r;
 r.client.entities.AuditLog.filter=async(query,options)=>{
  calls.push({query,options});
  const next=!!options.cursor;
  return {items:[{id:next?'older':'latest',description:next?'Older event':'Latest event'}],has_more:!next,next_cursor:next?null:'older-events'};
 };
 const draw=()=>{r.beforeRender();return ui.renderFeed({from:'2026-10-01',to:'2026-10-31'});};
 try{
  draw();await r.flush();assert.match(draw(),/Latest event/);
  r.buttons.find(button=>button.label==='Load more').onClick();draw();await r.flush();
  const html=draw();assert.match(html,/Older event/);assert.match(html,/Latest event/);assert.doesNotMatch(html,/Load more/);
  assert.equal(calls[1].options.cursor,'older-events');
  for(const {query} of calls)assert.deepEqual(query,{module:'accounting',created_date:{$gte:'2026-09-30T23:00:00.000Z',$lt:'2026-10-31T23:00:00.000Z'}});
 }finally{r.cleanup();delete globalThis.__register;}
});

test('journal register and full export share the selected date order and source-reference search across pages',async()=>{
 const ui=await compiled(),r=runtime(),requests=[];
 globalThis.__register=r;
 r.client.entities.JournalEntry.filter=async(query,options)=>{
  requests.push({query,options});
  return {items:[{id:options.cursor?'second':'first'}],has_more:!options.cursor,next_cursor:options.cursor?null:'cursor-2'};
 };
 try{
  const filters={q:'INV(9)',order:'oldest',status:'posted',source:'sales',from:'2026-10-01',to:'2026-10-31'};
  await ui.loadJournalPage(filters,'cursor-2');
  assert.deepEqual((await ui.loadJournalExport(filters)).map(j=>j.id),['first','second']);
  for(const {query,options} of requests){
   assert.equal(options.sort,'entry_date,created_date');
   assert.deepEqual(query.entry_date,{$gte:filters.from,$lte:filters.to});
   assert.equal(query.status,'posted');
   assert.equal(query.source_module,'sales');
   assert.deepEqual(query.$or.find(row=>row.source_document_id)?.source_document_id,{$regex:'INV\\(9\\)',$options:'i'});
  }
  assert.deepEqual(requests.map(r=>r.options.cursor),['cursor-2',undefined,'cursor-2']);
 }finally{r.cleanup();delete globalThis.__register;}
});

test('mobile journal cards show both sides of a draft and keep failures separate from zero totals',async()=>{
 const ui=await compiled(),r=runtime();
 r.phone=true;
 r.query='tab=journals&q=Draft+at+branch&status=draft&order=oldest';
 globalThis.__register=r;
 r.client.entities.JournalEntry.filter=async()=>({items:[{...journal,description:'Draft at branch',status:'draft',total_debit:0,total_credit:65}],has_more:false});
 r.client.entities.JournalEntry.aggregate=async options=>options.groupBy==='source_module'?{rows:[]}:{rows:[{status:'draft',count:1,sum_total_debit:0,sum_total_credit:65}]};
 const draw=()=>{r.beforeRender();return ui.render({readOnly:true});};
 try{
  draw();await r.flush();
  let html=draw();assert.match(html,/data-sleek-journal-list/);assert.match(html,/65 FCFA/);assert.match(html,/Drafts in view/);
  assert.match(html,/Posted credits<\/dt><dd[^>]*>0 FCFA/);assert.match(html,/value="Draft at branch"/);assert.match(html,/Oldest entry date/);
  assert.doesNotMatch(html,/New Journal|Post this draft|Delete draft journal/);
  r.client.entities.JournalEntry.filter=async()=>{throw Error('Journal service unavailable');};
  r.buttons.find(b=>b.label==='Refresh journals').onClick();draw();await r.flush();html=draw();
  assert.match(html,/Journal service unavailable/);assert.doesNotMatch(html,/data-sleek-journal-list|Posted credits<\/dt><dd[^>]*>0 FCFA/);
 }finally{r.cleanup();delete globalThis.__register;}
});

test('opening a journal from the phone register keeps the form open across a layout change and cancel restores the list',async()=>{
 const ui=await compiled(),r=runtime();
 r.phone=true;
 globalThis.__register=r;
 const draw=()=>{r.beforeRender();return ui.render();};
 try{
  draw();await r.flush();draw();r.buttons.find(b=>b.label==='New Journal').onClick();
  assert.match(draw(),/data-mobile-inline-journal/);r.phone=false;
  assert.match(draw(),/New Journal Entry/);r.buttons.find(b=>b.label==='Cancel').onClick();
  assert.match(draw(),/JV-API/);assert.deepEqual(r.navigation,[]);
 }finally{r.cleanup();delete globalThis.__register;}
});

test('shared register links preserve the date, source and account search on desktop and mobile, including the audit feed',async()=>{
 const ui=await compiled(),r=runtime();globalThis.__register=r;
 const filters={q:'Milk (25%)',from:'2026-10-01',to:'2026-10-31',source:'purchases',status:'posted',order:'oldest'};
 r.query=ui.journalRegisterParams(new URLSearchParams(),filters).toString();
 r.client.entities.JournalEntry.filter=async()=>({items:[{...journal,opening_reference:'COUNT-107',source_document_id:'source-id'}],has_more:false});
 try{
  for (const phone of [false,true]) {
   r.phone=phone;const paint=()=>{r.beforeRender();return ui.render({readOnly:true});};
   paint();await r.flush();const html=paint();
   const links=[...html.matchAll(/href="(\/accounting\/journals\/journal\?[^"]+)"/g)];
   assert.ok(links.length>=2);
   for(const [,link] of links){
    const target=new URL(link.replaceAll('&amp;','&'),'https://erp.test');
    const origin=new URL(target.searchParams.get('returnTo'),target);
    assert.equal(origin.pathname,'/accounting');assert.equal(origin.searchParams.get('tab'),'journals');
    assert.deepEqual(ui.journalFiltersFromParams(origin.searchParams),filters);
   }
   assert.ok(html.includes('COUNT-107'));assert.ok(html.includes('source-id'));
   assert.doesNotMatch(html,/>Actions<\/th>/);
  }
 }finally{r.cleanup();delete globalThis.__register;}
});

test('a line memo, account name, account code or recorded source reference finds the journal once within the requested period',async()=>{
 const ui=await compiled(),db=new PGlite();
 try{
  await db.exec(`create table journal_entry(id text, journal_number text, entry_date text, source_module text, status text, description text, source_document_type text, source_document_id text, extra_data jsonb);
   create table journal_line(journal_id text,account_number text,account_name text,description text);
   insert into journal_entry select id,'JV-'||id,day,'purchases',sts,'Purchase','','','{"opening_reference":"DO-771"}' from (values('active','2026-10-15','posted'),('earlier','2026-09-30','posted'),('draft','2026-10-15','draft')) as v(id,day,sts);
   insert into journal_line select id,'4010','Trade creditors','Milk (25%)' from journal_entry;
   insert into journal_line values ('active','4010','Trade creditors','Milk (25%)'),
   ('unrelated','4010','Trade creditors','Unattached narrative');`);
  const schema={table:'journal_entry',fields:Object.fromEntries('id journal_number entry_date source_module status description source_document_type source_document_id'.split(' ').map(key=>[key,{type:'string'}]))};
  for(const [q,expected] of [['milk (25%)',['active']],['trade CREDITORS',['active']],['4010',['active']],['DO-771',['active']],['Unattached narrative',[]],['Not a match',[]]]){
   const filter=ui.buildJournalQuery({q,status:'posted',source:'purchases',from:'2026-10-01',to:'2026-10-31'});
   const bindings=[],where=whereClause(filter,schema,bindings);
   const result=await db.query('SELECT id FROM journal_entry WHERE '+where,bindings);
   assert.deepEqual(result.rows.map(row=>row.id),expected,q);
  }
 }finally{await db.close();}
});
