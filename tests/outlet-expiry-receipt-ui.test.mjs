import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require=createRequire(import.meta.url);
const cwd=process.cwd();
const compiled=await build({stdin:{resolveDir:cwd,loader:'jsx',contents:"import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Form from './src/components/inventory/OutletExpiryReceiptForm.jsx';export const render=props=>renderToStaticMarkup(React.createElement(Form,props));"},
  bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'receipt-form',setup(b){
    b.onResolve({filter:/^react$/},args=>{
      const component=args.importer.match(/(OutletExpiryReceiptForm|OutletExpiryPointPicker|OutletExpiryProductGrid)\.jsx$/)?.[1];
      return component?{path:component,namespace:'form-hooks'}:undefined;
    });
    b.onLoad({filter:/.*/,namespace:'form-hooks'},({path:component})=>({
      resolveDir:cwd,contents:`
        import React from ${JSON.stringify(require.resolve('react'))};
        const runtime=()=>globalThis.__expiryForm, scope=${JSON.stringify(component)};
        export default {...React,createElement:(tag,props,...kids)=>{runtime().capture(tag,props,kids);return React.createElement(tag,props,...kids);}};
        export const useState=v=>runtime().state(scope,v),useRef=v=>runtime().ref(scope,v),useEffect=(fn,d)=>runtime().effect(scope,fn,d);
        export const useMemo=fn=>fn(),useCallback=fn=>fn,useId=React.useId;
      `,
    }));
    const mocks={
      '@/lib/i18n':"export * from './src/lib/i18n.js';",
      '@/lib/localization':"import {setLanguage} from './src/lib/i18n.js';export const useLocaleRender=()=>{const lang=globalThis.__expiryForm.lang;setLanguage(lang);return lang;};",
      '@/lib/formatters':"export const formatAccountingXAF=n=>n+' FCFA';",
      '@/lib/field-ops':'export const invokeFieldOps=async body=>({data:await globalThis.__expiryForm.request(structuredClone(body))});',
      '@/lib/router':"import React from 'react';export const Link=({to,children})=>React.createElement('a',{href:to},children);",
      '@/components/ui/button':"import React from 'react';export const Button=({children,variant,size,...props})=>{globalThis.__expiryForm.capture('button',props,children);return React.createElement('button',props,children);};",
      '@/components/ui/input':"import React from 'react';export const Input=props=>{globalThis.__expiryForm.capture('input',props);return React.createElement('input',props);};",
      '@/components/ui/picker-popdown':"export default function Popdown({open=true,children}){return open?children:null;}",
      '@/components/ui/command':`
        import React from 'react';
        export const Command=({children})=>React.createElement('div',null,children),CommandList=Command,CommandGroup=Command,CommandEmpty=Command;
        export const CommandInput=({onValueChange,value,placeholder,...props})=>React.createElement('input',{'aria-label':props['aria-label'],value,placeholder,onChange:e=>onValueChange?.(e.target.value)});
        export const CommandItem=({onSelect,value,children,disabled})=>{
          globalThis.__expiryForm.options.set(value,{onSelect,disabled});
          return React.createElement('button',{type:'button',disabled,onClick:()=>onSelect(value)},children);
        };
      `,
      '@/components/ui/dialog':"import React from 'react';export const Dialog=({children,onOpenChange})=>{globalThis.__expiryForm.dismiss=onOpenChange;return React.createElement('div',null,children);};export const DialogContent=({children})=>React.createElement('section',null,children),DialogHeader=DialogContent,DialogTitle=DialogContent,DialogDescription=DialogContent,DialogFooter=DialogContent;",
    };
    b.onResolve({filter:/^@\//},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'sim'}:undefined);
    b.onLoad({filter:/.*/,namespace:'sim'},({path})=>({resolveDir:cwd,contents:mocks[path]}));
  }}]});
const mod={exports:{}};new Function('require','module','exports',compiled.outputFiles[0].text)(require,mod,mod.exports);
const points=[
  {key:'customer:lowe',kind:'customer',name:'LOWE',location_id:'',customer_id:'lowe',customer_name:'LOWE',group_id:'lowe',group_name:'LOWE'},
  {key:'location:west',kind:'location',name:'Jouvence',location_id:'west',customer_id:'lowe',customer_name:'LOWE',group_id:'lowe',group_name:'LOWE'},
  {key:'customer:east',kind:'customer',name:'LOWE East',location_id:'',customer_id:'east',customer_name:'LOWE East',group_id:'lowe',group_name:'LOWE'},
  {key:'customer:market',kind:'customer',name:'Market',customer_id:'market',location_id:'',customer_name:'Market',group_id:'market',group_name:'Market'},
];
const locations=[{id:'packs',name:'Cup warehouse'},{id:'packs-2',name:'Reserve warehouse'}];
const products=[
  {id:'yog',name:'Yogurt 500g',unit:'ea',sku:'Y500',image_url:'/photos/yogurt-500g.jpg',available_quantity:5,shelf_quantity:8,cost_issue:'Some returns lack original cost.',packaging:[{product_id:'cup',product_name:'500g cup',per_unit:1}]},
  {id:'milk',name:'Milk',available_quantity:10,packaging:[]},
  {id:'blocked',name:'Pineapple',available_quantity:0,shelf_quantity:12,cost_issue:'The next delivery has no verifiable posted cost of goods sold. Review its stock issue and original sale journal.',packaging:[]},
];
function fixture(ctx,lang='en'){
  const r=Object.assign(hookRuntime(),{lang,calls:[],saved:[],closed:0,products});
  globalThis.__expiryForm=r;ctx.after(()=>{r.cleanup();delete globalThis.__expiryForm;});
  const result={id:'r1',reference:'RET-5',date:'2026-11-28',original_cost:1200,recovered_value:200,expired_loss:1000,journal_id:'j1',journal_number:'JE-1'};
  r.post=async body=>({record:Object.assign(result,{lines:body.lines,warehouse_name:locations.find(l=>l.id===body.warehouseId)?.name||'',recovered_value:body.usableConfirmed?200:0,expired_loss:body.usableConfirmed?1000:1200})});
  r.workspace=async key=>({date:'2026-11-28',...(!key&&{points}),locations,default_warehouse_id:'',products:key==='location:west'?r.products:[]});
  r.request=async body=>{r.calls.push(body);return body.action==='outletExpiryWorkspace'?r.workspace(body.pointKey):r.post(body);};
  const draw=()=>{r.beforeRender();r.options=new Map();return mod.exports.render({onSaved:v=>r.saved.push(v),onClose:()=>r.closed++});};
  const settle=async()=>{for(let i=0;i<3;i++){draw();await r.flush();}return draw();};
  const field=s=>r.controls.find(p=>p['aria-label']===s);
  const button=s=>r.buttons.find(p=>p.label===s||p['aria-label']===s);
  const change=(s,value)=>{assert.ok(field(s),s);field(s).onChange({target:{value}});return draw();};
  const click=s=>{assert.ok(button(s),s);assert.ok(!button(s).disabled,s);button(s).onClick({currentTarget:{}});return draw();};
  const selectOption=(trigger,value)=>{
    if(!r.options.has(value))click(trigger);
    const option=r.options.get(value);assert.ok(option,`Missing option ${value} in ${trigger}`);assert.ok(!option.disabled);
    option.onSelect(value);return draw();
  };
  const customer=id=>selectOption(lang==='fr'?'Choisir le client':'Choose customer',id);
  const outlet=key=>selectOption(lang==='fr'?'Choisir l’agence':'Choose branch',key);
  const branch=async()=>{await settle();customer('lowe');outlet('location:west');await settle();};
  const amount=(name='Yogurt 500g')=>(lang==='fr'?'Unités périmées : ':'Expired units: ')+name;
  return {r,result,draw,settle,field,button,click,change,branch,amount,customer,outlet};
}
const cup='500g cup · Yogurt 500g',review='Review return',confirm='Confirm return and receive packaging';

test('branch first; validate proven returnable units, counted packages and chosen destination before posting a mixed receipt',async ctx=>{
  const f=fixture(ctx);
  await f.settle();
  assert.deepEqual(f.r.calls,[{action:'outletExpiryWorkspace'}]);assert.equal(f.field(f.amount()),undefined);
  f.customer('lowe');await f.settle();
  assert.equal(f.field(f.amount()),undefined);assert.ok(!f.r.calls.some(body=>body.pointKey));
  f.outlet('location:west');const loaded=await f.settle();
  assert.deepEqual(f.r.calls.at(-1),{action:'outletExpiryWorkspace',pointKey:'location:west',pointDetailsOnly:true});
  assert.match(loaded,/no verifiable posted cost of goods sold/);assert.ok(f.field(f.amount('Pineapple')).disabled);
  assert.match(loaded,/src="\/photos\/yogurt-500g.jpg"/);assert.match(loaded,/Some returns lack original cost/);
  f.change(f.amount(),'6');assert.equal(f.field(f.amount())['aria-invalid'],true);assert.ok(f.button(review).disabled);
  f.change(f.amount(),'4');f.click('Go to packaging');f.change(cup,'5');assert.equal(f.field(cup).max,4);
  assert.equal(f.field(cup)['aria-invalid'],true);assert.equal(f.button(review),undefined);
  f.change(cup,'2');assert.equal(f.button(review),undefined);
  f.change('Packaging warehouse','packs');f.change(f.amount('Milk'),'2');assert.equal(f.button(review),undefined);
  f.change(f.amount('Milk'),'0');assert.equal(f.field('No packaging received for Milk'),undefined);
  assert.equal(f.button(review).disabled,false);assert.equal(f.field(cup).value,'2');
  f.change(f.amount('Milk'),'1');
  f.field('No packaging received for Milk').onChange({target:{checked:true}});f.draw();
  f.change('Paper receipt reference','  RET-5  ');const shown=f.click(review);
  assert.match(shown,/Cup warehouse/);assert.match(shown,/original production cost/);assert.match(shown,/500g cup/);
  await f.button(confirm).onClick();const receipt=f.draw();
  assert.deepEqual(f.r.calls.at(-1),{action:'recordOutletExpiryReceipt',requestKey:f.r.calls.at(-1).requestKey,customerId:'lowe',locationId:'west',date:'2026-11-28',warehouseId:'packs',usableConfirmed:true,reference:'RET-5',lines:[{product_id:'yog',quantity:4,replacement_due_quantity:4,recovered:[{product_id:'cup',quantity:2}]},{product_id:'milk',quantity:1,replacement_due_quantity:1,recovered:[]}]});
  assert.ok(f.r.calls.at(-1).requestKey);assert.deepEqual(f.r.saved,[f.result]);assert.equal(f.r.closed,0);
  assert.match(receipt,/Original production cost/);assert.match(receipt,/1200 FCFA/);assert.match(receipt,/200 FCFA/);
  assert.match(receipt,/Expired Loss expense/);assert.match(receipt,/1000 FCFA/);assert.match(receipt,/>5<\/strong> expired units/);assert.match(receipt,/Cup warehouse/);assert.match(receipt,/href="\/accounting\/journals\/j1"/);
});

test('set different replacement quantities, review them and keep them separate from packaging counts',async ctx=>{
  const f=fixture(ctx);await f.branch();
  f.change(f.amount(),'4');f.change(f.amount('Milk'),'2');f.click('No packaging recovered');
  f.change('Replacements owed','custom');
  const label='Still owed · Yogurt 500g';
  assert.equal(f.field(label).value,'4');
  f.change(label,'5');assert.ok(f.field(label)['aria-invalid']);assert.ok(f.button(review).disabled);
  f.change(label,'3');f.change('Still owed · Milk','0');
  const summary=f.click(review);assert.match(summary,/Still owed · 3/);assert.match(summary,/Still owed · 0/);
  await f.button('Confirm return').onClick();
  assert.deepEqual(f.r.calls.at(-1).lines.map(row=>[row.product_id,row.quantity,row.replacement_due_quantity,row.recovered]),[['yog',4,3,[]],['milk',2,0,[]]]);
  assert.match(f.draw(),/Replacements owed at collection · 3/);
});

test('zero recovery is explicit, needs no destination and supports a French-language return',async ctx=>{
  const f=fixture(ctx,'fr');await f.branch();assert.match(f.draw(),/Contrôlez sa sortie de stock/);
  f.change(f.amount(),'2');f.click('Aller aux emballages');assert.equal(f.button('Vérifier le retour'),undefined);
  f.click('Aucun emballage récupéré');assert.equal(f.field(cup).value,'0');assert.equal(f.field('Magasin des emballages'),undefined);
  f.change('Produits à remplacer','none');
  f.click('Vérifier le retour');await f.button('Confirmer le retour').onClick();
  const post=f.r.calls.at(-1);assert.equal(post.warehouseId,'');assert.equal(post.usableConfirmed,false);assert.deepEqual(post.lines[0].recovered,[]);
  assert.equal(post.lines[0].replacement_due_quantity,0);
  assert.match(f.draw(),/Charge de perte sur périmés/);
});

test('changing a sales point clears scoped items only after confirmation; cancelled drafts never post',async ctx=>{
  const f=fixture(ctx);await f.branch();f.change(f.amount(),'3');f.change(cup,'2');
  assert.match(f.outlet('customer:east'),/Changing the sales point/);
  f.click('Keep this point');assert.equal(f.field(f.amount()).value,'3');assert.equal(f.field(cup).value,'2');
  assert.equal(f.r.calls.at(-1).pointKey,'location:west');
  f.customer('market');f.click('Change point');await f.settle();
  assert.equal(f.r.calls.at(-1).pointKey,'customer:market');assert.equal(f.field(f.amount()),undefined);assert.equal(f.button(review).disabled,true);
  f.click('Close');assert.equal(f.r.closed,1);assert.ok(f.r.calls.every(b=>b.action==='outletExpiryWorkspace'));
});

test('a late outlet response cannot replace the selected branch catalogue or change the point posted',async ctx=>{
  const f=fixture(ctx), workspace=f.r.workspace;
  let releaseWest;
  f.r.workspace=async key=>{
    const data=await workspace(key);
    if(key==='location:west')return new Promise(resolve=>{releaseWest=()=>resolve(data);});
    if(key==='customer:east')return {...data,products:[{id:'juice',name:'Juice bottle',available_quantity:2,packaging:[]}]};
    return data;
  };
  await f.settle();f.customer('lowe');f.outlet('location:west');await f.r.flush();
  assert.equal(typeof releaseWest,'function');
  f.outlet('customer:east');await f.settle();f.change(f.amount('Juice bottle'),'2');
  releaseWest();await f.settle();
  assert.equal(f.field(f.amount()),undefined);assert.equal(f.field(f.amount('Juice bottle')).value,'2');
  f.click('No packaging recovered');f.click(review);await f.button('Confirm return').onClick();
  const post=f.r.calls.at(-1);assert.equal(post.customerId,'east');assert.equal(post.locationId,'');
  assert.deepEqual(post.lines,[{product_id:'juice',quantity:2,replacement_due_quantity:2,recovered:[]}]);
});

test('validation rejection preserves counts; uncertain network response and double tap retry the identical receipt only',async ctx=>{
  const f=fixture(ctx);await f.branch();f.change(f.amount(),'4');f.click('No packaging recovered');f.click(review);
  f.r.post=async()=>{throw Object.assign(Error('Available quantity changed'),{status:400});};
  await f.button('Confirm return').onClick();assert.match(await f.settle(),/Available quantity changed/);
  assert.equal(f.field(f.amount()).value,'4');assert.equal(f.field(cup).value,'0');f.change(f.amount(),'3');f.click(review);
  f.r.post=async()=>{throw Error('Network interrupted');};await f.button('Confirm return').onClick();
  assert.match(f.draw(),/Network interrupted/);assert.equal(f.button('Edit counts'),undefined);
  let finish;f.r.post=()=>new Promise(resolve=>{finish=resolve;});const retry=f.button('Retry this receipt');
  const req1=retry.onClick(),req2=retry.onClick();f.draw();f.r.dismiss(false);assert.equal(f.r.closed,0);
  finish({record:f.result});await Promise.all([req1,req2]);const posts=f.r.calls.filter(b=>b.action==='recordOutletExpiryReceipt');
  assert.equal(posts.length,3);assert.notEqual(posts[0].requestKey,posts[1].requestKey);assert.deepEqual(posts[1],posts[2]);assert.deepEqual(f.r.saved,[f.result]);
});
