import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {hookRuntime} from './helpers/commercial-ui.mjs';
const require=createRequire(import.meta.url);
async function ui(){
  const output=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {SupplierReceiveForm,SupplierPaymentForm,SupplierOrderForm} from './src/components/suppliers/SupplierDialogs.jsx';export const render=(props,payment=false)=>renderToStaticMarkup(React.createElement(payment==='order'?SupplierOrderForm:payment?SupplierPaymentForm:SupplierReceiveForm,props));`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,platform:'node',format:'cjs',write:false,
    plugins:[{name:'supplier-ui',setup(b){
      b.onResolve({filter:/^react$/},args=>args.importer.endsWith('SupplierDialogs.jsx')?{path:'hooks',namespace:'fixture'}:undefined);
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`import React from ${JSON.stringify(require.resolve('react'))};export default {...React,createElement:(tag,props,...children)=>{globalThis.__supplierUI.capture(tag,props,children);return React.createElement(tag,props,...children);}};export const useState=v=>globalThis.__supplierUI.state('form',v);export const useEffect=(fn,deps)=>globalThis.__supplierUI.effect('form',fn,deps);`,resolveDir:process.cwd()}));
      const mocks={
        '@/api/erpClient':`export const invalidateERPReads=()=>{};export const erp={functions:{invoke:(name,body)=>globalThis.__supplierUI.invoke(name,body)}};`,
        '@/components/ui/use-toast':`export const useToast=()=>({toast:v=>globalThis.__supplierUI.notifications.push(v)});`,
        '@/components/ui/dialog':`import React from 'react';export const Dialog=({children})=>React.createElement('div',null,children);export const DialogContent=Dialog,DialogHeader=Dialog,DialogTitle=Dialog,DialogFooter=Dialog;`,
        '@/components/ui/button':`import React from 'react';export function Button({children,...props}){globalThis.__supplierUI.capture('button',props,children);return React.createElement('button',props,children);}`,
        '@/components/ui/input':`import React from 'react';export function Input(props){globalThis.__supplierUI.inputs.push(props);return React.createElement('input',props);}`,
      };
      b.onResolve({filter:/^@\//},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'leaf'}:undefined);
      b.onLoad({filter:/.*/,namespace:'leaf'},args=>({contents:mocks[args.path],resolveDir:process.cwd()}));
    }}]});
  const mod={exports:{}};new Function('require','module','exports',output.outputFiles[0].text)(require,mod,mod.exports);return mod.exports.render;
}
function runtime(){const r=hookRuntime(),before=r.beforeRender.bind(r);r.inputs=[];r.beforeRender=()=>{before();r.inputs=[];};return r;}
test('an open purchase order refreshes supplier assignments and quotes without replacing draft lines',async()=>{
  const render=await ui(),r=runtime(),writes=[];
  let supplier={id:'supplier',name:'Supplier',supplier_items:[{product_id:'milk',unit:'kg',unit_price:180}]};
  const milk={id:'milk',name:'Milk',sku:'MILK',inventory_type:'raw_material',unit:'kg',cost:200};
  const cup={id:'cup',name:'New cup',sku:'CUP',inventory_type:'packaging',unit:'ea',cost:30};
  const unlisted={id:'carton',name:'Unlisted carton',sku:'CARTON',inventory_type:'packaging',unit:'ea',cost:50};
  const disabled={id:'disabled',name:'Inactive carton',sku:'D',inventory_type:'packaging',is_active:false};
  let products=[milk];
  r.invoke=async (_name,body)=>{
    if(body.catalogue)return {data:{supplier,products}};
    writes.push(body);
    return {data:{order:{id:'po'}}};
  };
  globalThis.__supplierUI=r;
  const props={data:{supplier,products:[milk,disabled],warehouses:[]},onClose:()=>{},onSaved:()=>{}};
  const paint=()=>{r.beforeRender();return render(props,'order');};
  const button=label=>r.buttons.find(b=>b['aria-label']===label || b.label===label);
  try{
    assert.doesNotMatch(paint(),/Inactive carton|New cup/);
    globalThis.window=new EventTarget();
    await r.flush();
    paint();button('Add Milk').onClick();
    supplier={...supplier,supplier_items:[{product_id:'milk',unit:'kg',unit_price:220},{product_id:'cup',unit:'ea',unit_price:33}]};
    products=[milk,cup,unlisted];
    window.dispatchEvent(new Event('soeicam:item-catalogue-changed'));
    await r.flush();
    const html=paint();assert.match(html,/New cup/);assert.doesNotMatch(html,/Unlisted carton/);
    button('Add New cup').onClick();
    paint();
    await button('Save purchase order').onClick();
    assert.deepEqual(writes[0].order.lines.map(item=>[item.product_id,item.quantity,item.unit,item.unit_price]),[['milk',1,'kg',180],['cup',1,'ea',33]]);
  }finally{r.cleanup();delete globalThis.window;delete globalThis.__supplierUI;}
});

test('receiving keeps an entered quantity and retry key after a failed submission',async()=>{
  const render=await ui(),r=runtime(),calls=[];let fail=true,saved=0,closed=0;
  r.invoke=async(name,body)=>{calls.push(body);if(fail)throw Error('Connection interrupted');return {data:{receipt:{id:'receipt'}}};};globalThis.__supplierUI=r;
  const props={data:{products:[{id:'milk',name:'Milk',inventory_type:'raw_material',lot_tracking:true}],warehouses:[{id:'warehouse',name:'Materials',warehouse_type:'raw_material',is_active:true}],orderLines:[{id:'line',po_id:'po',product_id:'milk',product_name:'Milk',quantity:10,received_quantity:4,unit:'kg'}]},order:{id:'po',po_number:'PO-01',warehouse_id:'warehouse'},onClose:()=>closed++,onSaved:()=>saved++};
  try{
    r.beforeRender();const html=render(props);assert.match(html,/Remaining: 6 kg/);
    r.inputs.find(p=>p['aria-label']==='Quantity received for Milk').onChange({target:{value:'3'}});
    r.beforeRender();render(props);assert.equal(r.buttons.find(b=>b.label==='Confirm receipt').disabled,true);
    r.inputs.find(p=>p['aria-label']==='Receipt memo').onChange({target:{value:'Three bags delayed'}});
    r.beforeRender();render(props);await r.buttons.find(b=>b.label==='Confirm receipt').onClick();
    assert.equal(closed,0);assert.equal(saved,0);assert.match(r.notifications.at(-1).description,/Connection interrupted/);
    r.beforeRender();render(props);assert.equal(r.inputs.find(p=>p['aria-label']==='Quantity received for Milk').value,'3');fail=false;await r.buttons.find(b=>b.label==='Confirm receipt').onClick();
    assert.equal(calls[0].requestKey,calls[1].requestKey);assert.equal(calls[1].action,'receiveSupplierOrder');assert.equal(calls[1].memo,'Three bags delayed');assert.deepEqual(calls[1].lines,[{po_line_id:'line',quantity:'3',expected_remaining:6}]);assert.equal(saved,1);assert.equal(closed,1);assert.equal(r.navigation.length,0);
  }finally{r.cleanup();delete globalThis.__supplierUI;}
});
test('purchase bill payment records directly and requires a treasury account and reference',async()=>{
  const render=await ui(),r=runtime();r.invoke=async()=>{throw Error('Should not run without required fields');};globalThis.__supplierUI=r;
  try{r.beforeRender();const html=render({data:{accounts:[{id:'till',name:'Cash till',balance:1000}]},bill:{id:'bill',bill_number:'BILL-01',po_id:'po',balance:500},onClose:()=>{},onSaved:()=>{}},true);assert.match(html,/Record the payment after paying the supplier/);assert.equal(r.buttons.find(b=>b.label==='Record payment').disabled,true);assert.match(html,/Cash till/);}finally{r.cleanup();delete globalThis.__supplierUI;}
});

test('cash orders post a treasury payment against the order before receiving its bill',async()=>{
  const render=await ui(),r=runtime(),calls=[];
  r.invoke=async(name,body)=>{calls.push(body);return {data:{payment:{status:'posted'}}};};
  globalThis.__supplierUI=r;
  const props={
    data:{accounts:[{id:'till',name:'Cash till',balance:1000}]},
    order:{id:'po',po_number:'PO-CASH',supplier_name:'Supplier'},
    advanceRemaining:500,onClose:()=>{},onSaved:()=>{},
  };
  try{
    r.beforeRender();
    const html=render(props,true);
    assert.match(html,/PO-CASH/);
    assert.match(html,/Unpaid order amount/);
    r.controls.find(c=>c.tag==='select').onChange({target:{value:'till'}});
    r.inputs.find(c=>!c.type).onChange({target:{value:'Cash receipt 123'}});
    r.beforeRender();render(props,true);
    const submit=r.buttons.find(b=>b.label==='Record payment');
    assert.equal(submit.disabled,false);
    await submit.onClick();
    const {requestKey,date,...payment}=calls[0];
    assert.ok(requestKey);
    assert.ok(date);
    assert.deepEqual(payment,{action:'recordPurchasePayment',orderId:'po',accountId:'till',amount:500,reference:'Cash receipt 123'});
  }finally{r.cleanup();delete globalThis.__supplierUI;}
});

test('finished goods receipt ignores the old materials destination and uses only an active Cold Room',async()=>{
  const render=await ui(),r=runtime(),calls=[];r.invoke=async(name,body)=>{calls.push(body);return {data:{receipt:{id:'receipt'}}};};globalThis.__supplierUI=r;
  const props={data:{products:[{id:'yola',name:'YOLA',inventory_type:'assembly'}],warehouses:[{id:'materials',name:'Materials store',warehouse_type:'raw_material',is_active:true},{id:'cold',name:'Cold Room',warehouse_type:'cold_room',is_active:true},{id:'closed',name:'Closed cold store',warehouse_type:'cold_room',is_active:false}],orderLines:[{id:'line',po_id:'po',product_id:'yola',product_name:'YOLA',quantity:10,received_quantity:0,unit:'ea'}]},order:{id:'po',po_number:'PO-02',warehouse_id:'materials'},onClose:()=>{},onSaved:()=>{}};
  try{
    r.beforeRender();render(props);r.inputs.find(i=>i['aria-label']==='Quantity received for YOLA').onChange({target:{value:'10'}});r.beforeRender();const html=render(props);assert.match(html,/Cold Room/);assert.doesNotMatch(html,/>Materials store<|>Closed cold store</);assert.equal(r.buttons.find(b=>b.label==='Confirm receipt').disabled,false);
    await r.buttons.find(b=>b.label==='Confirm receipt').onClick();assert.equal(calls[0].warehouseId,'cold');
  }finally{r.cleanup();delete globalThis.__supplierUI;}
});

test('finished goods receiving stays disabled until an active Cold Room exists',async()=>{
  const render=await ui(),r=runtime();r.invoke=async()=>{assert.fail('No receipt should be posted');};globalThis.__supplierUI=r;
  try{
    r.beforeRender();render({data:{products:[{id:'yola',inventory_type:'assembly'}],warehouses:[{id:'materials',name:'Materials',warehouse_type:'raw_material'}],orderLines:[{id:'line',po_id:'po',product_id:'yola',product_name:'YOLA',quantity:1,unit:'ea'}]},order:{id:'po',warehouse_id:'materials'},onClose:()=>{},onSaved:()=>{}});
    assert.equal(r.buttons.find(b=>b.label==='Confirm receipt').disabled,true);
  }finally{r.cleanup();delete globalThis.__supplierUI;}
});

test('tracked finished goods, ingredients and packaging receipts have quantity inputs only',async()=>{
  const render=await ui(),r=runtime(),calls=[];
  r.invoke=async(name,body)=>{calls.push(body);return {data:{receipt:{id:'receipt'}}};};
  globalThis.__supplierUI=r;
  const products=[
    {id:'cups',inventory_type:'packaging',expiry_tracking:true},
    {id:'milk',inventory_type:'raw_material',expiry_tracking:true,batch_tracking:true},
    {id:'yogurt',inventory_type:'assembly',expiry_tracking:true,lot_tracking:true,shelf_life_days:30},
  ];
  const props={data:{products,warehouses:[{id:'w',name:'Cold Room',warehouse_type:'cold_room',is_active:true}],
    orderLines:products.map(({id})=>({id,po_id:'po',product_id:id,product_name:id,quantity:10,unit:'ea'}))},
    order:{id:'po',warehouse_id:'w'},onClose:()=>{},onSaved:()=>{}};
  try {
    r.beforeRender();const html=render(props);
    assert.doesNotMatch(html,/batch|expiry|shelf life|printed lot/i);
    for(const {id} of products){r.inputs.find(input=>input['aria-label']==='Quantity received for '+id).onChange({target:{value:'10'}});r.beforeRender();render(props);}
    assert.equal(r.inputs.filter(input=>input.type==='date').length,1);
    const submit=r.buttons.find(b=>b.label==='Confirm receipt');
    assert.equal(submit.disabled,false);await submit.onClick();
    assert.equal(calls.length,1);
    assert.deepEqual(calls[0].lines,products.map(({id})=>({po_line_id:id,quantity:'10',expected_remaining:10})));
  }finally{r.cleanup();delete globalThis.__supplierUI;}
});
