import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require=createRequire(import.meta.url);
let renderer;
async function renderDetails(){
  if(renderer)return renderer;
  const mocks={
    '@/hooks/usePhoneLayout':'export const usePhoneLayout=()=>globalThis.batchView.phone;',
    '@/hooks/useCurrentUser':'export const useCurrentUser=()=>({role:"admin",user:{role:globalThis.batchView.userRole}});',
    '@/lib/router':'import React from "react";export const Link=({to,children})=>React.createElement("a",{href:to},children);',
    '@/lib/field-ops':'export const invokeFieldOps=body=>globalThis.batchView.request(body);',
    '@/lib/traceability':'export const traceBatch=()=>{};',
    '@/components/quality/MobileBatchTrace':'export default ()=>null;',
    '@/components/ui/button':'import React from "react";export const Button=({children,variant,...p})=>{globalThis.batchView.capture("button",p,children);return React.createElement("button",p,children);};',
    '@/components/ui/input':'import React from "react";export const Input=p=>{globalThis.batchView.controls.push(p);return React.createElement("input",p);};',
    '@/components/ui/textarea':'import React from "react";export const Textarea=p=>{globalThis.batchView.controls.push(p);return React.createElement("textarea",p);};',
  };
  const result=await build({stdin:{contents:'import React from "react";import {renderToStaticMarkup} from "react-dom/server";import Details from "./src/components/manufacturing/AssemblyBuildDetails.jsx";export const draw=()=>renderToStaticMarkup(React.createElement(Details,{order:{id:"order-1",product_id:"yogurt",product_name:"Yogurt",batch_number:"B12"}}));',resolveDir:process.cwd()},platform:'node',format:'cjs',bundle:true,jsx:'automatic',write:false,plugins:[{name:'batch-view',setup(b){
    const files=/Assembly(?:BuildDetails|CorrectionForm)\.jsx$/;
    b.onResolve({filter:/^react$/},a=>files.test(a.importer)?{path:a.importer,namespace:'hooks'}:undefined);
    b.onLoad({filter:/.*/,namespace:'hooks'},a=>({contents:`import React from ${JSON.stringify(require.resolve('react'))};export default React;const k=${JSON.stringify(a.path)};export const useState=v=>globalThis.batchView.state(k,v),useRef=v=>globalThis.batchView.ref(k,v),useEffect=(f,d)=>globalThis.batchView.effect(k,f,d);`,resolveDir:process.cwd()}));
    b.onResolve({filter:/^react\/jsx-runtime$/},a=>files.test(a.importer)?{path:'capture',namespace:'elements'}:undefined);
    b.onLoad({filter:/.*/,namespace:'elements'},()=>({contents:`import {jsx as single,jsxs as multi,Fragment} from ${JSON.stringify(require.resolve('react/jsx-runtime'))};export {Fragment};const capture=(f,tag,p,k)=>{if(tag==='form')globalThis.batchView.form=p;return f(tag,p,k);};export const jsx=(...args)=>capture(single,...args),jsxs=(...args)=>capture(multi,...args);`,resolveDir:process.cwd()}));
    b.onResolve({filter:/^@\//},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'leaf'}:undefined);
    b.onLoad({filter:/.*/,namespace:'leaf'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));
  }}]});
  const module={exports:{}};new Function('require','module','exports',result.outputFiles[0].text)(require,module,module.exports);renderer=module.exports.draw;return renderer;
}

test('the full posted batch is visible to manufacturing staff, and only the signed-in GM can save a correction',async()=>{
  const render=await renderDetails();
  for(const phone of [true,false])for(const userRole of ['user','admin']){
    const r=hookRuntime(),calls=[];
    globalThis.batchView=Object.assign(r,{phone,userRole});
    let quantity=12,number='B12';
    const output={id:'order-1',product_id:'yogurt',product_name:'Yogurt',unit:'ea',total_cost:100};
    r.request=async body=>{
      calls.push(body);
      if(body.action==='assemblyBatchHistory')return {data:{batch:{batch_number:number,outputs:[{...output,quantity},{...output,id:'order-2',product_name:'Chocolate',quantity:3}],materials:[]}}};
      if(body.action==='assemblyCorrectionWorkspace')return {data:{revision:'current',batch_number:number,production_date:'2026-12-07',rows:[{...output,quantity}],actualMaterials:[],materialOptions:[],notes:''}};
      if(body.action==='correctAssemblyBuild'){quantity=body.rows[0].quantity;number=body.batchNumber;return {data:{}};}
      throw Error('Unexpected operation');
    };
    const draw=()=>{r.beforeRender();return render();};
    try{
      draw();await r.flush();const html=draw();assert.match(html,/B12/);assert.match(html,/Chocolate/);
      const edit=r.buttons.find(b=>b.label==='Edit Batch');
      if(userRole==='user'){assert.equal(edit,undefined);continue;}
      edit.onClick();draw();await r.flush();draw();
      const printed=r.controls.find(c=>c.type==='text');
      assert.equal(printed.value,'B12');
      printed.onChange({target:{value:'00a+12/9'}});draw();
      r.controls.find(c=>c.type==='date').onChange({target:{value:'2026-12-06'}});draw();
      r.controls.find(c=>c.type==='number').onChange({target:{value:'15'}});
      r.controls.find(c=>c.required&&!c.type).onChange({target:{value:'Tray count'}});
      draw();await r.form.onSubmit({preventDefault(){}});
      draw();await r.flush();assert.match(draw(),/Assembly correction saved/);
      const saved=calls.find(b=>b.action==='correctAssemblyBuild');
      assert.equal(saved.productionDate,'2026-12-06');assert.equal(saved.batchNumber,'00a+12/9');assert.match(draw(),/00a\+12\/9/);assert.equal(saved.reason,'Tray count');assert.equal(saved.rows[0].quantity,15);
      assert.equal(saved.revision,'current');assert.match(saved.requestKey,/^[a-f\d-]{36}$/);
      assert.equal(calls.at(-1).action,'assemblyBatchHistory');
    }finally{r.cleanup();delete globalThis.batchView;}
  }
});
