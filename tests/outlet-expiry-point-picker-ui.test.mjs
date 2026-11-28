import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require = createRequire(import.meta.url);
const hooks = `import React from ${JSON.stringify(require.resolve('react'))};
export default {...React, createElement(type, props, ...children) {
  globalThis.__outletPicker.capture(type, props, children);
  return React.createElement(type, props, ...children);
}};
export const useState = v => globalThis.__outletPicker.state('picker', v);
export const useMemo = fn => fn();
export const useRef = React.useRef;`;
const mocks = {
  '@/lib/localization': "export const useLocaleRender = () => globalThis.__outletPicker.lang;",
  '@/components/ui/picker-popdown': "export default function Picker({children}) { return children; }",
  '@/components/ui/command': `import React from 'react';
    export function Command({children,filter}){globalThis.__outletPicker.filter=filter;return children;}
    export function CommandInput(props){return React.createElement('input',props);}
    export function CommandItem(props){globalThis.__outletPicker.options.push(props);return React.createElement('div',null,props.children);}
    export const CommandList=({children})=>children,CommandEmpty=()=>null;`,
  'test-picker-hooks':hooks,
};
const compiled = await build({
  stdin: {resolveDir:process.cwd(),loader:'jsx',contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
  import Picker from './src/components/inventory/OutletExpiryPointPicker.jsx';export const render=props=>renderToStaticMarkup(React.createElement(Picker,props));`},
  bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'return-point-interactions',setup(b) {
    b.onResolve({filter:/^react$/},args => args.importer.endsWith('OutletExpiryPointPicker.jsx') ? {path:'test-picker-hooks',namespace:'mock'} : undefined);
    b.onResolve({filter:/^@\//},args => Object.hasOwn(mocks,args.path) ? {path:args.path,namespace:'mock'} : undefined);
    b.onLoad({filter:/.*/,namespace:'mock'},({path})=>({contents:mocks[path],resolveDir:process.cwd()}));
  }}],
});
const mod={exports:{}};
new Function('require','module','exports',compiled.outputFiles[0].text)(require,mod,mod.exports);
const points=[
  {key:'customer:m',name:'MAHIMA',customer_id:'m',group_id:'m',group_name:'MAHIMA',group_number:'M-1'},
  {key:'customer:j',name:'Jouvènce',customer_id:'j',group_id:'m',group_name:'MAHIMA',group_number:'M-1'},
  {key:'location:counter',name:'Comptoir',customer_id:'j',customer_name:'Jouvènce',location_id:'counter',group_id:'m',group_name:'MAHIMA',group_number:'M-1'},
  {key:'customer:s',name:'Maison',customer_id:'s'},
];

test('choosing a customer narrows the branch dropdown, respects the controlled selection and supports branch or customer lookup',ctx=>{
  const ui=Object.assign(hookRuntime(),{lang:'fr'});
  globalThis.__outletPicker=ui;
  ctx.after(()=>{ui.cleanup();delete globalThis.__outletPicker;});
  let selection={groupId:'',pointKey:''},request;
  const render=(disabled=false)=>{
    ui.beforeRender();ui.options=[];
    return mod.exports.render({...selection,points,disabled,onSelect:next=>{request=next;}});
  };
  const trigger=label=>ui.buttons.find(b=>b['aria-label']===label);
  const option=id=>ui.options.find(item=>item.value===id);
  render();trigger('Choisir le client').onClick();render();
  assert.deepEqual(ui.options.map(item=>item.value),['m','s']);
  assert.equal(ui.filter('m','jouvence',option('m').keywords),1);
  assert.equal(ui.filter('m','m-1',option('m').keywords),1);
  assert.equal(ui.filter('s','jouvence',option('s').keywords),0);
  option('m').onSelect();assert.deepEqual(request,{groupId:'m',pointKey:''});
  assert.doesNotMatch(render(),/Choisir l’agence/);
  selection=request;const branches=render();
  assert.match(branches,/Point de vente principal/);
  assert.deepEqual(ui.options.map(item=>item.value),['customer:m','location:counter','customer:j']);
  assert.ok(option('location:counter').keywords.includes('Jouvènce'));
  option('location:counter').onSelect();
  assert.deepEqual(request,{groupId:'m',pointKey:'location:counter'});
  selection=request;assert.match(render(),/Comptoir/);
  trigger('Choisir le client').onClick();render();option('s').onSelect();
  assert.deepEqual(request,{groupId:'s',pointKey:'customer:s'});
  selection=request;render(true);assert.equal(trigger('Choisir le client').disabled,true);assert.equal(trigger('Choisir l’agence'),undefined);
});
