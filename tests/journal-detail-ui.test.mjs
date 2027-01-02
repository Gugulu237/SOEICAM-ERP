import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {hookRuntime} from './helpers/commercial-ui.mjs';
const require=createRequire(import.meta.url);
async function renderer(){
 const mocks={
 '@/api/erpClient':'export const erp=new Proxy({},{get:(_,key)=>globalThis.__journalDetail.client[key]});',
 '@/lib/router':'import React from "react";export const useParams=()=>({id:"journal"}),useSearchParams=()=>[new URLSearchParams(globalThis.__journalDetail.query||"")],useNavigate=()=>path=>globalThis.__journalDetail.navigation.push(path),useBack=path=>()=>globalThis.__journalDetail.navigation.push(path),Link=({to,children})=>React.createElement("a",{href:to},children);',
 '@/hooks/useCurrentUser':'export const useCurrentUser=()=>globalThis.__journalDetail.viewer||({user:{id:"gm"},isAdmin:true,role:"admin"});',
 '@/lib/localization':'export const useLocaleRender=()=>{};',
 '@/components/shared/PageHeader':'import React from "react";export default ({title,actions,back})=>{globalThis.__journalDetail.back=back;return React.createElement("header",null,title,actions);};',
 '@/components/ui/use-toast':'export const useToast=()=>({toast:v=>globalThis.__journalDetail.notifications.push(v)});',
 '@/components/ui/button':'import React from "react";export const Button=({children,...props})=>{globalThis.__journalDetail.capture("button",props,children);return React.createElement("button",props,children);};'
 };
 const output=await build({stdin:{contents:"import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Detail from './src/views/JournalDetail.jsx';export const render=()=>renderToStaticMarkup(React.createElement(Detail));",loader:'jsx',resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'journal-detail',setup(b){
 b.onResolve({filter:/^react$/},a=>a.importer.endsWith('JournalDetail.jsx')?{path:'hooks',namespace:'fixture'}:undefined);
 b.onResolve({filter:/^react$/},a=>a.importer.endsWith('JournalSourceRecord.jsx')?{path:'source-hooks',namespace:'source-fixture'}:undefined);
 b.onLoad({filter:/.*/,namespace:'source-fixture'},()=>({contents:'import React from '+JSON.stringify(require.resolve('react'))+';export default React;export const useState=v=>globalThis.__journalDetail.state("source",v);',resolveDir:process.cwd()}));
 b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'import React from '+JSON.stringify(require.resolve('react'))+';export default React;const rt=()=>globalThis.__journalDetail;export const useState=v=>rt().state("detail",v),useRef=v=>rt().ref("detail",v),useEffect=(fn,d)=>rt().effect("detail",fn,d),useCallback=(fn,deps)=>{const r=rt().ref("detail",{});if(!r.current.deps||deps.some((v,i)=>v!==r.current.deps[i]))r.current={fn,deps};return r.current.fn;};',resolveDir:process.cwd()}));
 b.onResolve({filter:new RegExp('^@/')},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));
 }}]});const m={exports:{}};new Function('require','module','exports',output.outputFiles[0].text)(require,m,m.exports);return m.exports.render;
}
const journal={id:'journal',journal_number:'JV-PAGED',entry_date:'2026-09-30',status:'posted',source_module:'opening_balances',source_document_type:'OpeningBalances',total_debit:1000,total_credit:1000};
test('a posted savings journal offers its private deposit receipt to the reviewer',async()=>{
 const r=hookRuntime(),render=await renderer();
 r.client={entities:{JournalEntry:{get:async()=>({...journal,source_module:'treasury',source_document_type:'TreasuryTransaction',savings_receipt_uri:'private/test-receipt'})},JournalLine:{filter:async()=>({items:[],has_more:false})}}};
 globalThis.__journalDetail=r;
 try {
  r.beforeRender();render();await r.flush();r.beforeRender();
  const html=render();assert.match(html,/View deposit receipt/);assert.doesNotMatch(html,/href="private\//);
 } finally {r.cleanup();delete globalThis.__journalDetail;}
});
test('journal detail renders every API page rather than treating the pagination envelope as an array',async()=>{
 const r=hookRuntime(),render=await renderer(),reads=[];r.client={entities:{JournalEntry:{get:async()=>journal},JournalLine:{filter:async(q,o)=>{reads.push(o);return o.cursor?{items:[{id:'credit',account_number:'1000',account_name:'Capital',debit:0,credit:1000}],has_more:false}:{items:[{id:'debit',account_number:'5700',account_name:'Factory cash',debit:1000,credit:0}],has_more:true,next_cursor:'page-two'};}}}};globalThis.__journalDetail=r;
 try{r.beforeRender();render();await r.flush();r.beforeRender();const html=render();assert.match(html,/JV-PAGED/);assert.match(html,/Factory cash/);assert.match(html,/Capital/);assert.equal(reads.length,2);assert.equal(reads[1].cursor,'page-two');assert.equal(r.buttons.some(b=>b.label==='Reverse Journal'),false);}
 finally{r.cleanup();delete globalThis.__journalDetail;}
});
test('failed or incomplete journal reads show a retry action and can recover without a page refresh',async()=>{
 const r=hookRuntime(),render=await renderer();let fail=true;r.client={entities:{JournalEntry:{get:async()=>journal},JournalLine:{filter:async()=>{if(fail)throw Error('Connection interrupted');return {items:[{id:'line',account_name:'Recovered account',debit:1000,credit:0}],has_more:false};}}}};globalThis.__journalDetail=r;const draw=()=>{r.beforeRender();return render();};
 try{draw();await r.flush();assert.match(draw(),/Connection interrupted/);assert.ok(r.buttons.find(b=>b.label==='Retry loading journal'));fail=false;await r.buttons.find(b=>b.label==='Retry loading journal').onClick();assert.match(draw(),/Recovered account/);}
 finally{r.cleanup();delete globalThis.__journalDetail;}
});


test('journal detail exposes real source links for invoice and Commercial sale corrections',async()=>{
 for(const [type,path] of [['Invoice','/sales/invoices/source-id'],['FieldSale','/field-review/source-id']]){
  const r=hookRuntime(),render=await renderer();r.client={entities:{JournalEntry:{get:async()=>({...journal,source_module:'sales',source_document_type:type,source_document_id:'source-id'})},JournalLine:{filter:async()=>({items:[],has_more:false})}}};globalThis.__journalDetail=r;
  try{r.beforeRender();render();await r.flush();r.beforeRender();const html=render();assert.match(html,new RegExp('href="'+path+'"'));assert.match(html,/Open source document/);assert.equal(r.buttons.some(button=>button.label==='Correct journal'),false);}
  finally{r.cleanup();delete globalThis.__journalDetail;}
 }
});

test('a reviewer can inspect the exact payment and return to the filtered register',async()=>{
 const r=hookRuntime(),render=await renderer(),reads=[];
 const target='/accounting?tab=journals&from=2026-11-01&to=2026-11-30&q=milk';
 r.query=new URLSearchParams({returnTo:target}).toString();
 r.client={entities:{
  JournalEntry:{get:async()=>({...journal,source_document_type:'Payment',source_document_id:'receipt-7',posted_by:'accountant-1'})},
  JournalLine:{filter:async()=>({items:[],has_more:false})},
  Payment:{get:async id=>{reads.push(id);return {id,payment_number:'PAY-007',reference:'SLIP-321',party_name:'Example Dairy',amount:2700,invoice_numbers:'INV-012',notes:'Milk delivery'};}},
 }};
 globalThis.__journalDetail=r;
 const draw=()=>{r.beforeRender();return render();};
 try{
  draw();await r.flush();assert.match(draw(),/accountant-1/);assert.deepEqual(reads,[]);
  await r.buttons.find(b=>b.label==='View supporting record').onClick();
  const html=draw();for(const result of ['PAY-007','SLIP-321','Example Dairy','INV-012','Milk delivery'])assert.ok(html.includes(result));
  assert.deepEqual(reads,['receipt-7']);assert.ok(html.includes('href="'+target.replaceAll('&','&amp;')+'"'));assert.match(html,/Back to Journal Entries/i);
 }finally{r.cleanup();delete globalThis.__journalDetail;}
});

test('restricted sources keep the journal readable and an external return URL falls back to journals',async()=>{
 const r=hookRuntime(),render=await renderer();
 r.viewer={role:'cashier',principalRole:'cashier',allowedModules:['accounting']};
 r.query=new URLSearchParams({returnTo:'https://example.invalid/'}).toString();
 r.client={entities:{JournalEntry:{get:async()=>({...journal,source_document_type:'Invoice',source_document_id:'hidden'})},JournalLine:{filter:async()=>({items:[],has_more:false})}}};
 globalThis.__journalDetail=r;
 try{
  r.beforeRender();render();await r.flush();r.beforeRender();const html=render();
  assert.match(html,/JV-PAGED/);assert.doesNotMatch(html,/href="\/sales\/invoices|Open source document/);
  assert.match(html,/href="\/accounting\?tab=journals"/);assert.doesNotMatch(html,/href="https:\/\/example/);
 }finally{r.cleanup();delete globalThis.__journalDetail;}
});

test('bill and treasury evidence uses the exact linked record and handles unavailable evidence independently',async()=>{
 const render=await renderer();
 for(const [type,source,label] of [
   ['Bill',{bill_number:'BIL-120',supplier_name:'Workshop supplier',total:16000},'BIL-120'],
   ['TreasuryTransaction',{transaction_number:'TR-008',reference:'BANK-170',amount:12500},'BANK-170'],
 ]){
  const r=hookRuntime();let available=false;
  r.client={entities:{
    JournalEntry:{get:async()=>({...journal,source_document_type:type,source_document_id:'linked-id'})},
    JournalLine:{filter:async()=>({items:[],has_more:false})},
    [type]:{get:async id=>{assert.equal(id,'linked-id');if(!available)throw Object.assign(Error('Forbidden'),{status:403});return {id,...source};}}
  }};
  globalThis.__journalDetail=r;const paint=()=>{r.beforeRender();return render();};
  try{
   paint();await r.flush();paint();await r.buttons.find(b=>b.label==='View supporting record').onClick();
   const denied=paint();assert.match(denied,/Access to this source record is restricted/);assert.match(denied,/JV-PAGED/);assert.doesNotMatch(denied,new RegExp(label));
   available=true;await r.buttons.find(b=>b.label==='Retry').onClick();assert.match(paint(),new RegExp(label));
  }finally{r.cleanup();delete globalThis.__journalDetail;}
 }
});
