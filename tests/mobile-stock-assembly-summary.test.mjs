import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {stockExpirySummary} from '../src/lib/stock-expiry-summary.js';
import {inventoryStockIndex} from '../src/lib/inventory-workspace.js';
import {finishedGoodsMargin} from '../src/lib/finished-goods-margin.js';
import {hookRuntime} from './helpers/commercial-ui.mjs';
import {assemblyDetailSummary,assemblyDetailLine} from '../src/lib/assembly-detail-summary.js';

test('nearest expiry follows positive physical balances, including expired, held and outbound stock',()=>{
  const balances=[
    {product_id:'p',quantity:0,expiry_date:'2000-01-01'},
    {product_id:'p',quantity:-2,expiry_date:'2001-01-01'},
    {product_id:'p',quantity:5,expiry_date:'2026-12-20',qc_status:'approved'},
    {product_id:'p',quantity:3,expiry_date:'2026-11-01',qc_status:'held'},
    {product_id:'p',quantity:'2',expiry_date:'2026-11-05',warehouse_id:'vehicle'},
  ],before=structuredClone(balances),summary=stockExpirySummary(balances,'2026-11-10');
  assert.deepEqual(summary.get('p'),{date:'2026-11-01',expired:true,positiveBatches:3,missingDates:0,invalidDates:0});
  assert.deepEqual(balances,before);
  assert.equal(summary.has('unpermitted-product'),false,'the read projection cannot add an unprovided scope');
});

test('unknown and invalid calendar dates remain distinct from known dates and expiry today is current',()=>{
  const summary=stockExpirySummary([
    {product_id:'mixed',quantity:1,expiry_date:'2026-11-10'},
    {product_id:'mixed',quantity:1,expiry_date:''},
    {product_id:'mixed',quantity:1,expiry_date:'2026-02-31'},
    {product_id:'unknown',quantity:1},
    {product_id:'leap',quantity:1,expiry_date:'2028-02-29'},
  ],'2026-11-10');
  assert.deepEqual(summary.get('mixed'),{date:'2026-11-10',expired:false,positiveBatches:3,missingDates:1,invalidDates:1});
  assert.equal(summary.get('unknown').date,null);
  assert.equal(summary.get('leap').date,'2028-02-29');
});

test('exhausted, invalid and blank quantities cannot revive an old batch expiry',()=>{
  for(const quantity of [0,-1,null,undefined,'',NaN,'invalid',Infinity,true])assert.equal(stockExpirySummary([{product_id:'p',quantity,expiry_date:'2026-01-01'}]).size,0);
});

const milk={id:'milk',name:'Milk',inventory_type:'raw_material',unit_of_measure:'kg',purchase_unit:'bag',purchase_to_storage_factor:25,purchase_price:30000,current_cost:1000};
const cup={id:'cup',name:'Cup',inventory_type:'raw_material',category:'Packaging',unit_of_measure:'ea',current_cost:80};
const components=[{product_id:'milk',quantity:0.5,unit:'kg',unit_cost:1000},{product_id:'cup',quantity:1,unit:'ea',unit_cost:30,cost_source:'manual'},{component_type:'other',product_name:'Allocation',quantity:1,unit:'use',unit_cost:20,cost_source:'manual'}];

test('assembly totals follow current registered unit conversions and preserve deliberate overrides without writes',()=>{
  const item={components,yogurt_units_per_bucket:52},before=structuredClone({item,milk,cup}),summary=assemblyDetailSummary(item,[milk,cup]);
  assert.equal(summary.yieldUnits,52);
  assert.equal(summary.materialUnitCost,620);
  assert.equal(summary.materialTotal,32240);
  assert.equal(summary.packagingUnitCost,30);
  assert.equal(summary.packagingBucketCost,1560);
  assert.equal(summary.totalUnitCost,650);
  assert.equal(summary.otherComponents,true);
  assert.equal(summary.packaging.length,1,'legacy categorized packaging keeps its per-unit basis');
  assert.deepEqual(assemblyDetailLine(components[0],[milk,cup],52),{quantity:26,unitCost:1200,total:31200});
  assert.deepEqual({item,milk,cup},before);
});

test('missing costs stay unknown and no bucket yield is inferred from a product size',()=>{
  const summary=assemblyDetailSummary({size:'500 g',components:[...components,{product_id:'missing',quantity:1,unit:'ea',unit_cost:99}]},[milk,cup]);
  assert.equal(summary.yieldUnits,null);
  assert.equal(summary.materialTotal,null);
  assert.equal(summary.totalUnitCost,null);
  assert.equal(summary.packagingUnitCost,30);
  assert.equal(summary.packagingBucketCost,null);
  assert.deepEqual(assemblyDetailLine({product_id:'missing',quantity:1,unit:'ea',unit_cost:99},[milk,cup]),{quantity:1,unitCost:null,total:null});
});

const require=createRequire(import.meta.url);
let renderer;
async function phoneCatalogue(products, balances,filter='all') {
  renderer ||= build({
    stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
      import GroupedItems from './src/components/inventory/GroupedItems.jsx';
      export const render=props=>renderToStaticMarkup(<GroupedItems {...props}/>);`,resolveDir:process.cwd(),loader:'jsx'},
    bundle:true,platform:'node',format:'cjs',write:false,
    plugins:[{name:'phone-catalogue',setup(builder){
      builder.onResolve({filter:/^react$/},args=>/(?:GroupedItems|MobileStockList)\.jsx$/.test(args.importer)?{path:args.importer,namespace:'stock-hooks'}:undefined);
      builder.onLoad({filter:/.*/,namespace:'stock-hooks'},({path})=>({contents:`import React from ${JSON.stringify(require.resolve('react'))};
        const runtime=()=>globalThis.__mobileStock, key=${JSON.stringify(path)};
        export const useState=v=>runtime().state(key,v),useRef=v=>runtime().ref(key,v),useMemo=f=>f();
        export default {...React,createElement:(tag,props,...children)=>{runtime().capture(tag,props,children);return React.createElement(tag,props,...children);}};`,resolveDir:process.cwd()}));
      builder.onResolve({filter:/^@\/hooks\/usePhoneLayout$/},()=>({path:'phone',namespace:'stock-fixture'}));
      builder.onResolve({filter:/^@\/components\/shared\/ProductQuickView$/},()=>({path:'dialog',namespace:'stock-fixture'}));
      builder.onLoad({filter:/.*/,namespace:'stock-fixture'},({path})=>({contents:path==='phone'?'export const usePhoneLayout=()=>true;':
        "import React from 'react';export default function Dialog({title,children}){return React.createElement('section',{role:'dialog','aria-label':title},children)}",resolveDir:process.cwd()}));
    }}],
  }).then(out=>{const module={exports:{}};new Function('require','module','exports',out.outputFiles[0].text)(require,module,module.exports);return module.exports.render;});
  const render=await renderer, runtime=hookRuntime();
  globalThis.__mobileStock=runtime;
  const {quantities}=inventoryStockIndex(balances,[],undefined,products);
  function draw(){runtime.beforeRender();return render({products,balances,quantities,filter});}
  function open(item){
    const button=runtime.buttons.find(button=>button['aria-label']==='Item details for '+item.name);
    assert.ok(button);button.onClick({currentTarget:{}});return draw();
  }
  return {draw,open,close(){runtime.cleanup();delete globalThis.__mobileStock;}};
}

test('phone stock highlights the recorded quantity; tapping the item opens prices, cost, margin and expiry',async()=>{
  const product={id:'p',name:'Yogurt',inventory_type:'assembly',unit_of_measure:'ea',selling_price:850,current_cost:500};
  product.finished_goods_margin=finishedGoodsMargin(product);
  const catalogue=await phoneCatalogue([product],[
    {product_id:'p',quantity:3,expiry_date:'2000-01-01',qc_status:'held'},
    {product_id:'p',quantity:2},
  ]);
  try {
    const list=catalogue.draw(),text=list.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
    assert.match(text,/5 units On hand/);assert.doesNotMatch(list,/Expired|FCFA|Gross margin|Cost|Available for sale/);
    const details=catalogue.open(product);
    assert.match(details,/role="dialog"/);assert.match(details,/850 FCFA/);assert.match(details,/500 FCFA/);
    assert.match(details,/Gross margin/);assert.match(details,/Expired/);assert.match(details,/datetime="2000-01-01"/i);
    assert.match(details,/Some batch expiry dates are unknown/);
  } finally {catalogue.close();}
});

test('phone finished stock groups sizes before pagination and retains each SKU and its count',async()=>{
  const products=[
    {id:'big',name:'Brassé nature 1kg',size:'1 kg'},
    {id:'bottle',name:'À boire fraise 330g'},
    {id:'cup',name:'Brassé citron 250g'}
  ].map(p=>({...p,inventory_type:'assembly',unit_of_measure:'ea'}));
  const c=await phoneCatalogue(products,products.map((p,index)=>({product_id:p.id,quantity:index+2})),'finished');
  try{
    const html=c.draw(),headings=[...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map(m=>m[1].replace(/<[^>]+>/g,'').trim());
    assert.deepEqual(headings,['Brassé 250 g','Brassé 1000 g','Drinkable 330 g']);
    const positions=['cup','big','bottle'].map(id=>html.indexOf('id="stock-quantity-'+id+'"'));
    assert.ok(positions[0]>=0 && positions[0]<positions[1] && positions[1]<positions[2]);
    assert.match(c.open(products[2]),/role="dialog" aria-label="Brassé citron 250g"/);
  }finally{c.close();}
});

test('zero, fractional and unknown physical quantities remain distinct on phones and packaging expiry stays in details',async()=>{
  const unknown={id:'unknown',name:'Sugar',inventory_type:'raw_material',unit_of_measure:'kg'};
  const catalogue=await phoneCatalogue([cup,milk,unknown],[
    {product_id:'cup',quantity:0,expiry_date:'2000-01-01'}, {product_id:'milk',quantity:1.25}, {product_id:'unknown',quantity:'bad'},
  ]);
  try {
    const list=catalogue.draw(),text=list.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
    assert.match(text,/0 units On hand/);assert.match(text,/1.25 kg On hand/);assert.match(text,/Not available On hand/);
    assert.doesNotMatch(list,/FCFA|Expired|No expiry required|Cost/);
    const packaging=catalogue.open(cup);assert.match(packaging,/No expiry required/);assert.match(packaging,/80 FCFA/);
    assert.doesNotMatch(packaging,/Expired|Expiry unknown|dates are unknown|2000-01-01/);
    const raw=catalogue.open(milk);assert.doesNotMatch(raw,/expiry|Expired/);assert.match(raw,/1,?000 FCFA/);
  } finally {catalogue.close();}
});
