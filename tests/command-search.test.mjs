import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require=createRequire(import.meta.url);
const react=JSON.stringify(require.resolve('react'));
const dialog=JSON.stringify(resolve('src/components/layout/CommandSearchDialog.jsx'));
const fixtures={
  '@/lib/router':`export const useLocation=()=>globalThis.__commandUI.location;
    export const useNavigate=()=>(path,options)=>globalThis.__commandUI.navigation.push({path,options});`,
  '@/hooks/useCurrentUser':'export const useCurrentUser=()=>globalThis.__commandUI.user;',
  '@/lib/localization':"export const useLocaleRender=()=> 'en';",
  '@/api/erpClient':`export const erp={entities:new Proxy({}, {get:(_,entity)=>{
    const read=(...args)=>globalThis.__commandUI.read(entity,args);
    return {list:read,filter:read};
  }})};`,
  '@/components/ui/command':`import React from 'react';
    export const CommandDialog=({open,children})=>open?children:null;
    export const CommandList=({children})=>children;
    export const CommandEmpty=CommandList,CommandGroup=CommandList;
    export function CommandInput(props){globalThis.__commandUI.input=props;return null;}
    export function CommandItem({value,onSelect,children}){
      globalThis.__commandUI.items.set(value,onSelect);
      return React.createElement('div',null,children);
    }`,
};
const bundle=await build({
  stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
    import Search from './src/components/layout/CommandSearch.jsx';
    export const render=()=>renderToStaticMarkup(React.createElement(Search));`,loader:'jsx',resolveDir:process.cwd()},
  bundle:true,platform:'node',format:'cjs',write:false,
  plugins:[{name:'command-ui',setup(b){
    b.onResolve({filter:/^react$/},({importer})=>{
      if(importer.endsWith('CommandSearch.jsx'))return {path:'launcher',namespace:'command-hooks'};
      if(importer.endsWith('CommandSearchDialog.jsx'))return {path:'dialog',namespace:'command-hooks'};
    });
    b.onLoad({filter:/.*/,namespace:'command-hooks'},({path:key})=>({resolveDir:process.cwd(),contents:`
      import React from ${react};
      export default {...React,createElement:(tag,props,...children)=>{
        globalThis.__commandUI.capture(tag,props,children);
        return React.createElement(tag,props,...children);
      }};
      export const useState=initial=>globalThis.__commandUI.state('${key}',initial);
      export const useEffect=(fn,deps)=>globalThis.__commandUI.effect('${key}',fn,deps);
      ${key==='launcher'?`import Dialog from ${dialog}; export const lazy=()=>Dialog,Suspense=React.Suspense;`:''}`}));
    b.onResolve({filter:/^@\//},a=>Object.hasOwn(fixtures,a.path)?{path:a.path,namespace:'fixture'}:undefined);
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:fixtures[a.path],resolveDir:process.cwd()}));
  }}],
});
const mod={exports:{}};
new Function('require','module','exports',bundle.outputFiles[0].text)(require,mod,mod.exports);

async function openSearch(t,user,read=()=>[]){
  const state=hookRuntime();
  state.user=user;state.reads=[];state.location={pathname:'/inventory',search:'',hash:''};
  state.read=(entity,args)=>{state.reads.push(entity);return read(entity,args);};
  const previousWindow=globalThis.window,previousDocument=globalThis.document;
  globalThis.__commandUI=state;globalThis.window={location:state.location};
  globalThis.document={addEventListener(){},removeEventListener(){}};
  t.after(()=>{state.cleanup();delete globalThis.__commandUI;globalThis.window=previousWindow;globalThis.document=previousDocument;});
  const paint=()=>{state.items=new Map();state.beforeRender();return mod.exports.render();};
  const trigger=()=>state.buttons.find(button=>button['aria-haspopup']==='dialog');
  const settle=async()=>{paint();await state.flush();return paint();};
  paint();await state.flush();paint();trigger().onClick();await settle();
  return {state,paint,settle,trigger,async type(value){state.input.onValueChange(value);return settle();}};
}

test('workspace shortcuts require no data load and close on a query-only route commit',async t=>{
  const f=await openSearch(t,{role:'admin',principalRole:'admin'});
  assert.ok(f.state.items.has('Customer directory'));
  assert.ok(f.state.items.has('Journal Entries'));
  await f.type('   ');
  assert.deepEqual(f.state.reads,[]);
  Object.assign(f.state.location,{pathname:'/accounting',search:'?tab=statements'});
  // Arrive on Statements, then open the search from that screen.
  await f.settle();f.trigger().onClick();await f.settle();
  f.state.items.get('Journal Entries')();
  assert.deepEqual(f.state.navigation,[{path:'/accounting?tab=journals',options:{replaceOverlay:true}}]);
  assert.equal(f.trigger()['aria-expanded'],true,'slow navigation keeps the dialog open until the route commits');
  f.state.location.search='?tab=journals';
  await f.settle();assert.equal(f.trigger()['aria-expanded'],false);
  f.trigger().onClick();await f.settle();f.state.items.get('Journal Entries')();f.paint();
  assert.equal(f.trigger()['aria-expanded'],false,'selecting the current screen closes the dialog immediately');
  assert.equal(f.state.navigation.length,1);
});

test('invoice search opens the exact posted invoice only when its customer page is available',async t=>{
  const invoice={id:'inv-42',customer_id:'point',status:'posted',invoice_number:'INV-42',customer_name:'Point'};
  const f=await openSearch(t,{role:'admin',principalRole:'admin'},entity=>entity==='Invoice'?[invoice]:[]);
  await f.type('INV-42');
  const invoiceKey='invoice INV-42 Point';
  f.state.items.get(invoiceKey)();
  assert.equal(f.state.navigation.at(-1).path,'/customers/point/invoices/inv-42');
  f.state.user={role:'cashier',principalRole:'cashier',allowedModules:['accounting']};
  await f.settle();
  f.state.items.get(invoiceKey)();
  assert.equal(f.state.navigation.at(-1).path,'/accounting/receivables');
});

test('typing once loads authorized branch records and opens the selected branch in the directory',async t=>{
  const records=[
    {id:'br/2',business_name:'Jouvence',parent_id:'parent',town:'Yaoundé',neighbourhood:'Biyem-Assi',customer_number:'C-42'},
    {id:'parent',business_name:'MAHIMA'},
    {id:'removed',business_name:'Retired branch',customer_removed_at:'2026-11-15'},
  ];
  const f=await openSearch(t,{role:'commercial',principalRole:'commercial',allowedModules:['customers']},()=>records);
  assert.ok(f.state.items.has('Customer directory'));
  assert.equal(f.state.items.has('Journal Entries'),false);
  assert.deepEqual(f.state.reads,[]);
  const html=await f.type('jouvence');
  assert.match(html,/MAHIMA \/ Jouvence/);
  assert.doesNotMatch(html,/Retired branch/);
  const branch=[...f.state.items.keys()].find(key=>key.includes('Jouvence'));
  for(const term of ['MAHIMA','C-42','Biyem-Assi','Yaoundé'])assert.ok(branch.includes(term),term);
  await f.type('C-42');assert.deepEqual(f.state.reads,['Customer']);
  f.state.items.get(branch)();
  assert.deepEqual(f.state.navigation,[{path:'/customers?view=list&customer=br%2F2',options:{replaceOverlay:true}}]);
  await f.type('');assert.equal(f.state.items.has(branch),false);
});

test('default role restrictions and a single elevated module cannot grant customer or journal search',async t=>{
  const f=await openSearch(t,{role:'driver',principalRole:'driver'});
  assert.equal(f.state.items.has('Customer directory'),false);
  assert.equal(f.state.items.has('Journal Entries'),false);
  await f.type('customer');
  assert.equal(f.state.reads.includes('Customer'),false);
  f.state.reads=[];f.state.user={role:'admin',principalRole:'warehouse_manager',employee:{id:'w',full_access_modules:['inventory']},allowedModules:['inventory']};
  await f.settle();
  assert.equal(f.state.items.has('Customer directory'),false);
  assert.equal(f.state.items.has('Journal Entries'),false);
  assert.ok(f.state.reads.includes('Product'));
  assert.equal(f.state.reads.includes('Customer'),false);
});

test('late results from a previous employee scope cannot replace the current employee’s search results',async t=>{
  const user={role:'commercial',principalRole:'commercial',allowedModules:['customers'],employee:{id:'first'}};
  let release;
  const f=await openSearch(t,user,()=>f.state.user.employee.id==='first'
    ? new Promise(done=>{release=done;})
    : [{id:'new',business_name:'Current scope'}]);
  await f.type('customer');
  f.state.user={...user,employee:{id:'second'}};
  assert.match(await f.settle(),/Current scope/);
  release([{id:'old',business_name:'Previous scope'}]);
  await f.state.flush();
  const html=f.paint();
  assert.match(html,/Current scope/);assert.doesNotMatch(html,/Previous scope/);
});
