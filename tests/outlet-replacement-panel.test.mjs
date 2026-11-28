import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require=createRequire(import.meta.url),cwd=process.cwd();
const compiled=await build({
  stdin:{resolveDir:cwd,contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
    import Panel from './src/components/sales/OutletReplacementPanel.jsx';
    export const render=props=>renderToStaticMarkup(React.createElement(Panel,props));`},
  bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'replacement-ui',setup(b){
    b.onResolve({filter:/^react$/},a=>a.importer.endsWith('OutletReplacementPanel.jsx')?{path:'hooks',namespace:'test'}:undefined);
    const mocks={
      hooks:`import React from ${JSON.stringify(require.resolve('react'))};
        const r=()=>globalThis.__replacementPanel;
        export default {...React,createElement:(tag,props,...children)=>{r().capture(tag,props,children);return React.createElement(tag,props,...children)}};
        export const useEffect=(f,d)=>r().effect('panel',f,d),useState=v=>r().state('panel',v),useRef=v=>r().ref('panel',v);`,
      '@/lib/business-date':"export const businessDate=()=>'2026-11-28';",
      '@/lib/localization':"export const useLocaleRender=()=>globalThis.__replacementPanel.language;",
      '@/lib/i18n':"export const uiMessage=s=>s;",
      '@/lib/field-ops':"export const invokeFieldOps=async body=>({data:await globalThis.__replacementPanel.request(body)});",
      '@/components/ui/button':"import React from 'react';export function Button({children,variant,size,...props}){globalThis.__replacementPanel.capture('button',props,children);return React.createElement('button',props,children);}",
    };
    b.onResolve({filter:/^@\//},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'test'}:undefined);
    b.onLoad({filter:/.*/,namespace:'test'},a=>({contents:mocks[a.path],resolveDir:cwd}));
  }}],
});
const mod={exports:{}};
new Function('require','module','exports',compiled.outputFiles[0].text)(require,mod,mod.exports);
const row=(id,toReplace,changes={})=>({id,point_key:'location:east',customer_name:'Example Market',location_name:'East Branch',product_name:'Plain 500 g',
  reference:'COL-'+id,date:'2026-11-12',collected_quantity:toReplace,owed_quantity:toReplace,issued_quantity:0,remaining_quantity:toReplace,status:'pending',deliveries:[],...changes});
function fixture(initial,props={},language='en') {
  const runtime=hookRuntime(); globalThis.__replacementPanel=runtime;runtime.language=language;
  let rows=initial;const calls=[];
  runtime.request=async body=>{
    calls.push(structuredClone(body));
    if(body.action==='outletReplacementWorkspace')return {rows,canDeliver:true,canReview:true};
    if(runtime.reject)throw Error('Connection interrupted');
    if(body.action==='recordOutletReplacementDelivery'){
      rows=rows.map(r=>{
        const sent=body.lines.find(l=>l.receipt_line_id===r.id)?.quantity||0;
        return sent?{...r,issued_quantity:r.issued_quantity+sent,remaining_quantity:r.remaining_quantity-sent,status:sent===r.remaining_quantity?'fulfilled':'partial',
          deliveries:[...r.deliveries,{id:'del',reference:'DEL-07',date:body.date,quantity:sent}]}:r;
      });
      return {id:'del',reference:'DEL-07'};
    }
    throw Error('Unexpected action');
  };
  const draw=()=>{runtime.beforeRender();return mod.exports.render(props);};
  const button=part=>runtime.buttons.find(b=>b.label.includes(part) || b['aria-label']?.includes(part));
  return {runtime,draw,button,calls,props,async ready(){draw();await runtime.flush();return draw();},
    async open(){await this.ready();button(language==='fr'?'Remplacements en attente':'Outstanding replacements').onClick();return draw();},
    close(){runtime.cleanup();delete globalThis.__replacementPanel;}};
}

test('supply confirms a partial delivery against its collection and refreshes stock once after a successful retry',async()=>{
  let refreshed=0;
  const f=fixture([row('first',6),row('later',3,{date:'2026-11-27'})],{customerId:'parent',locationId:'east',deliveryDate:'2026-11-25',onDelivered:()=>refreshed++});
  try{
    assert.match(await f.open(),/9 units owed/);
    assert.deepEqual(f.calls,[{action:'outletReplacementWorkspace',customerId:'parent',locationId:'east'}]);
    f.button('Fill all quantities').onClick();f.draw();
    const [one,later]=f.runtime.controls.filter(c=>c.type==='number');
    assert.equal(one.value,'6');assert.equal(later.disabled,true);assert.equal(later.value,'');
    one.onChange({target:{value:'7'}});assert.match(f.draw(),/up to the outstanding quantity/);
    assert.ok(f.button('Confirm delivery').disabled);
    one.onChange({target:{value:'2'}});f.draw();f.runtime.reject=true;
    await f.button('Confirm delivery').onClick();assert.match(f.draw(),/Connection interrupted/);
    const first=f.calls.at(-1);assert.equal(refreshed,0);
    f.runtime.reject=false;await f.button('Confirm delivery').onClick();
    assert.deepEqual(f.calls.at(-1),first);
    assert.deepEqual(first.lines,[{receipt_line_id:'first',quantity:2}]);assert.equal(first.date,'2026-11-25');assert.equal(first.pointKey,'location:east');
    const result=await f.ready();assert.match(result,/7 units owed/);assert.match(result,/DEL-07/);assert.equal(refreshed,1);
  }finally{f.close();}
});

test('the all-period promotions panel groups balances by branch and protects read-only users',async()=>{
  const f=fixture([row('a',2),row('b',3,{point_key:'location:west',location_name:'West Branch'}),
    row('c',1,{point_key:'location:west',location_name:'West Branch',status:'review',remaining_quantity:null})],{allowWrites:false},'fr');
  try{
    const html=await f.open();assert.match(html,/5 unités à remplacer/);assert.match(html,/2 points de vente/);assert.match(html,/1 à vérifier/);
    assert.deepEqual(f.calls,[{action:'outletReplacementWorkspace'}]);
    f.button('West Branch').onClick();
    const west=f.draw();assert.match(west,/COL-b/);assert.match(west,/COL-c/);assert.doesNotMatch(west,/COL-a|Confirmer la livraison|Confirmer le solde/);
    assert.equal(f.runtime.controls.filter(c=>c.type==='number').length,0);
  }finally{f.close();}
});

test('changing the chosen supply branch immediately hides balances from its predecessor',async()=>{
  const f=fixture([row('south',8)],{customerId:'parent',locationId:'south',deliveryDate:'2026-11-29'});
  try{
    await f.open();assert.ok(f.button('Confirm delivery').disabled);assert.ok(f.button('Fill all quantities').disabled);
    f.props.locationId='north';
    assert.doesNotMatch(f.draw(),/COL-south|8 units owed/);
    f.runtime.request=async body=>{assert.equal(body.locationId,'north');return {rows:[],canDeliver:false,canReview:false};};
    await f.runtime.flush();assert.match(f.draw(),/No outstanding replacements/);
  }finally{f.close();}
});

test('field sales can explicitly request head office while normal sales keep destination resolution and named branches',async()=>{
  const f=fixture([],{customerId:'parent',locationId:'',headOffice:true});
  try{
    await f.ready();
    assert.deepEqual(f.calls.at(-1),{action:'outletReplacementWorkspace',customerId:'parent',headOffice:true});
    f.props.headOffice=false;await f.ready();
    assert.deepEqual(f.calls.at(-1),{action:'outletReplacementWorkspace',customerId:'parent',locationId:''});
    f.props.locationId='branch';await f.ready();
    assert.deepEqual(f.calls.at(-1),{action:'outletReplacementWorkspace',customerId:'parent',locationId:'branch'});
  }finally{f.close();}
});

test('an accountant can confirm zero still owed on a historical collection without recording a delivery',async()=>{
  const line=row('older',4,{status:'review',owed_quantity:null,remaining_quantity:null});
  const f=fixture([line],{customerId:'parent',locationId:'east'});
  try{
    await f.open();assert.ok(f.button('Confirm balance').disabled);
    const action=[];
    f.runtime.request=async body=>{
      action.push(body);
      return body.action==='reviewOutletReplacement'?{}:{rows:[],canDeliver:true,canReview:true};
    };
    f.runtime.controls.find(c=>c.type==='number').onChange({target:{value:'0'}});
    f.draw();assert.ok(f.button('Confirm balance').disabled);
    f.runtime.controls.find(c=>c.maxLength===200).onChange({target:{value:'Prior delivery slip 12'}});
    f.draw();await f.button('Confirm balance').onClick();
    assert.deepEqual(action.map(a=>a.action),['reviewOutletReplacement']);
    assert.equal(action[0].owedQuantity,0);assert.equal(action[0].receiptLineId,'older');assert.equal(action[0].pointKey,'location:east');
    assert.match(await f.ready(),/No outstanding replacements/);
  }finally{f.close();}
});
