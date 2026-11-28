import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require=createRequire(import.meta.url);
const compiled=await build({stdin:{resolveDir:process.cwd(),contents:"import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Register from './src/components/accounting/AccountantStockRegister.jsx';export const draw=refreshKey=>renderToStaticMarkup(React.createElement(Register,{refreshKey}));"},format:'cjs',platform:'node',bundle:true,write:false,plugins:[{name:'stock-register',setup(b){
  b.onResolve({filter:/^react$/},args=>/AccountantStockRegister\.jsx$/.test(args.importer)?{path:'hooks',namespace:'register-hooks'}:undefined);
  b.onLoad({filter:/.*/,namespace:'register-hooks'},()=>({resolveDir:process.cwd(),contents:`import React from ${JSON.stringify(require.resolve('react'))};export default React;export const useState=value=>globalThis.__stockRegister.state('panel',value),useEffect=(fn,deps)=>globalThis.__stockRegister.effect('panel',fn,deps);`}));
  const mocks={
    '@/lib/AuthContext':"export const useAuth=()=>({user:{id:globalThis.__stockRegister.userId}});",
    '@/lib/field-ops':"export const invokeFieldOps=body=>globalThis.__stockRegister.request(body);",
    '@/lib/localization':"export const useLocaleRender=()=>globalThis.__stockRegister.language;",
    '@/lib/router':"import React from 'react';export const Link=({to,children})=>React.createElement('a',{href:to},children);",
  };
  b.onResolve({filter:/^@\//},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'register-leaf'}:undefined);
  b.onLoad({filter:/.*/,namespace:'register-leaf'},args=>({resolveDir:process.cwd(),contents:mocks[args.path]}));
}}]});
const module={exports:{}};
new Function('require','module','exports',compiled.outputFiles[0].text)(require,module,module.exports);

test('French register shows recovered packaging separately, links the source and immediately drops stale costs on refresh or identity change',async()=>{
  const runtime=hookRuntime();globalThis.__stockRegister=runtime;
  runtime.userId='accountant';runtime.language='fr';
  const receipt={id:'example',kind:'return',date:'2026-11-28',reference:'SLIP-21',point:'Jouvence',expense:350,original_cost:420,recovered_value:70,
    warehouse:'Stock emballages',quantity:3,recorded_by_name:'Comptable',lines:[{name:'Yaourt',quantity:3,recovered:[{name:'Pot',quantity:2}]}],journal_id:'entry/1',journal_number:'JE-001'};
  runtime.request=async body=>{assert.deepEqual(body,{action:'accountantStockRegister'});return {data:{records:[receipt]}};};
  const draw=key=>{runtime.beforeRender();return module.exports.draw(key);};
  try{
    assert.match(draw(0),/Chargement/);await runtime.flush();const html=draw(0);
    for(const expected of ['SLIP-21','Jouvence','Comptable','Yaourt','Pot','Stock emballages','350 FCFA','70 FCFA','420 FCFA','/accounting/journals/entry%2F1'])assert.ok(html.includes(expected),expected);
    assert.match(html,/<details/);
    let complete;runtime.request=()=>new Promise(resolve=>{complete=resolve;});
    assert.doesNotMatch(draw(1),/SLIP-21/);await runtime.flush();
    runtime.userId='next';runtime.request=async()=>({data:{records:[]}});
    assert.match(draw(1),/Chargement/);await runtime.flush();complete({data:{records:[receipt]}});await runtime.flush();
    const changed=draw(1);assert.match(changed,/Aucun retour/);assert.doesNotMatch(changed,/SLIP-21|350 FCFA/);
  }finally{runtime.cleanup();delete globalThis.__stockRegister;}
});
