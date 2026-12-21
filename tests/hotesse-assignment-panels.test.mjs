import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require=createRequire(import.meta.url);
async function renderer(){
  const output=await build({stdin:{contents:"import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Panel from './src/components/outlets/HotesseAssignments.jsx';export const render=props=>renderToStaticMarkup(React.createElement(Panel,props));",resolveDir:process.cwd()},
    jsx:'transform',bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'assignments',setup(builder){
      const mocks={
        'react':"import React from "+JSON.stringify(require.resolve('react'))+";const r=()=>globalThis.__assignments;export default {...React,createElement:(tag,props,...children)=>{r().capture(tag,props,children);return React.createElement(tag,props,...children)}};export const useEffect=(fn,deps)=>r().effect('form',fn,deps),useState=v=>r().state('form',v),useRef=v=>r().ref('form',v);",
        '@/components/ui/button':"import React from 'react';export const Button=({children,variant,size,...props})=>{globalThis.__assignments.capture('button',props,children);return React.createElement('button',props,children)};",
        '@/components/ui/input':"import React from 'react';export const Input=props=>React.createElement('input',props);",
        '@/lib/field-ops':"export const invokeFieldOps=body=>globalThis.__assignments.invoke(body),errorMessage=e=>e.message;",
      };
      builder.onResolve({filter:/^(?:react$|@\/)/},args=>args.importer.endsWith('HotesseAssignments.jsx')&&Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'assignment-mock'}:undefined);
      builder.onLoad({filter:/.*/,namespace:'assignment-mock'},args=>({contents:mocks[args.path],resolveDir:process.cwd()}));
    }}]});
  const module={exports:{}};new Function('require','module','exports',output.outputFiles[0].text)(require,module,module.exports);return module.exports.render;
}

test('employee and customer profiles edit the same point and preserve its other assigned workers',async()=>{
  const render=await renderer(),customers=[{id:'shop',business_name:'MAHIMA'},{id:'coron',parent_id:'shop',business_name:'Coron'}];
  const employees=[{id:'a',full_name:'Ann',status:'active'},{id:'b',full_name:'Beth',status:'active'}];
  let outlet={id:'door',customer_id:'coron',name:'Retail floor',assigned_hotesse_ids:['b']};
  const calls=[];
  async function open(props){
    const runtime=hookRuntime();globalThis.__assignments=runtime;
    runtime.invoke=async body=>{
      calls.push(body);
      if(body.action==='outletRoster')return {data:{customers:customers.filter(c=>!body.customerId||c.id===body.customerId),locations:[structuredClone(outlet)],employees}};
      assert.equal(body.action,'assignHotesse');
      assert.deepEqual(body.expectedEmployeeIds,outlet.assigned_hotesse_ids);
      outlet={...outlet,assigned_hotesse_ids:body.employeeIds};
      return {data:{location:structuredClone(outlet)}};
    };
    const draw=()=>{runtime.beforeRender();return render(props)};
    draw();runtime.buttons.find(b=>b['aria-expanded']===false).onClick();draw();await runtime.flush();draw();
    return {runtime,draw};
  }
  try{
    const employee=await open({employeeId:'a'});
    assert.deepEqual(calls[0],{action:'outletRoster'});
    await employee.runtime.buttons.find(b=>b['aria-label']==='Assign MAHIMA / Coron / Retail floor').onClick();
    assert.match(employee.draw(),/Remove assignment for MAHIMA \/ Coron \/ Retail floor/);
    assert.deepEqual(outlet.assigned_hotesse_ids,['b','a']);
    employee.runtime.cleanup();
    const customer=await open({customerId:'coron'});
    assert.deepEqual(calls[2],{action:'outletRoster',customerId:'coron'});
    customer.runtime.controls.find(c=>c.tag==='select').onChange({target:{value:'outlet:door'}});
    customer.draw();
    await customer.runtime.buttons.find(b=>b['aria-label']==='Remove assignment for Ann').onClick();
    assert.match(customer.draw(),/Remove assignment for Beth/);
    assert.deepEqual(outlet.assigned_hotesse_ids,['b']);
    assert.ok(calls.filter(c=>c.action==='assignHotesse').every(c=>c.customerId==='coron'&&c.locationId==='door'&&c.requestKey));
    customer.runtime.cleanup();
  }finally{delete globalThis.__assignments;}
});
