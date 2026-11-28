import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {finishedGoodsMargin} from '../src/lib/finished-goods-margin.js';
const require=createRequire(import.meta.url);
const out=await build({stdin:{contents:`
 import React from 'react';
 import {renderToStaticMarkup} from 'react-dom/server';
 import Margin from './src/components/items/FinishedGoodsMargin.jsx';
 import Groups from './src/components/inventory/GroupedItems.jsx';
 import Mobile from './src/components/inventory/MobileStockList.jsx';
 import Quick from './src/components/items/QuickItemPanel.jsx';
 import Fields from './src/components/items/InventoryFields.jsx';
 import PhoneDetails from './src/components/items/MobileItemOverview.jsx';
 export const render=(kind,props)=>renderToStaticMarkup(React.createElement({Margin,Groups,Mobile,Quick,Fields,PhoneDetails}[kind],props));
`,loader:'jsx',resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'item-navigation',setup(builder){
 builder.onResolve({filter:/^@\/lib\/router$/},args=>args.importer.endsWith('MobileItemOverview.jsx')?{path:'router',namespace:'margin-test'}:undefined);
 builder.onLoad({filter:/.*/,namespace:'margin-test'},()=>({contents:'export const useNavigate=()=>()=>{};'}));
}}]});
const mod={exports:{}};new Function('require','module','exports',out.outputFiles[0].text)(require,mod,mod.exports);
const product={id:'sample-item',name:'Sample biscuit',inventory_type:'assembly',unit_of_measure:'ea',selling_price:1192.5,current_cost:600};
const margin=finishedGoodsMargin(product);
test('the quick margin details show the entered sales price and production cost without tax calculations or labels',()=>{
 const html=mod.exports.render('Margin',{value:margin});assert.match(html,/Finished product margin/);assert.match(html,/Sales price/);assert.match(html,/Production cost \/ unit/);assert.match(html,/Gross profit \/ unit/);assert.match(html,/49\.7%/);assert.match(html,/registered unit cost/);assert.match(html,/Based on the current catalogue price and production cost, before operating expenses\./);assert.match(html,/Actual sales margins may differ with discounts and the batches sold\./);assert.doesNotMatch(html,/VAT|TVA|Net sales price|Net selling price/i);
 assert.equal(mod.exports.render('Margin',{}),'');
 const missing=mod.exports.render('Margin',{value:finishedGoodsMargin({...product,current_cost:0}),compact:true});assert.match(missing,/Not available/);assert.doesNotMatch(missing,/100%/);
});

test('A finished item shows the same carrying-cost margin in the catalogue and every saved-item editor',()=>{
 const item={id:'test-biscuit',name:'Test oat biscuit box',sku:'TEST-OAT-BOX',unit_of_measure:'ea',inventory_type:'finished_product',selling_price:460,current_cost:281.60};
 const valuation=finishedGoodsMargin(item,[{product_id:item.id,warehouse_id:'factory',quantity:24,total_value:6775.68}],[{id:'factory',warehouse_type:'cold_room'}]);
 const catalogue=mod.exports.render('Groups',{products:[{...item,finished_goods_margin:valuation}],filter:'finished',quantities:new Map([[item.id,24]]),balances:[]});
 assert.match(catalogue,/38\.6%/);
 const recipeCost=269.10;
 function editors(price,projection) {
  const form={...item,selling_price:price},stock={status:'ready',data:{unit:'ea',warehouses:[],quantity_on_hand:24,finished_goods_margin:projection}};
  return [
   mod.exports.render('Quick',{item,draft:form,stock}),
   mod.exports.render('Fields',{form,set(){},accounts:[],suppliers:[],isAssembly:true,isEdit:true,estimatedCost:recipeCost,margin:projection}),
   mod.exports.render('PhoneDetails',{item,form,quantity:24,cost:recipeCost,margin:projection}),
  ];
 }
 for(const html of editors(460,valuation)){assert.match(html,/38\.6%/);assert.match(html,/average carrying cost/);assert.match(html,/282\.32 FCFA/);assert.match(html,/177\.68 FCFA/);assert.doesNotMatch(html,/41\.5%/);}
 for(const html of editors('520',valuation))assert.match(html,/45\.7%/);
 for(const html of editors('',valuation)){assert.match(html,/Record a selling price/);assert.doesNotMatch(html,/>38\.6%<|>100(?:\.0)?%/);}
 for(const html of editors(460,null))assert.doesNotMatch(html,/Gross margin|38\.6%|41\.5%/);
});
test('desktop cards show the finished margin while phone rows highlight the stock quantity',()=>{
 const item={...product,current_cost:999,finished_goods_margin:margin};
 const desktop=mod.exports.render('Groups',{products:[item],filter:'finished',quantities:new Map([['sample-item',4]]),balances:[]});assert.match(desktop,/Gross margin/);assert.match(desktop,/49\.7%/);
 const phone=mod.exports.render('Mobile',{rows:[{item,variant:{size:'box'},group:'Biscuits'}],quantities:new Map([['sample-item',4]])});
 const text=phone.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
 assert.match(text,/4 units On hand/);assert.doesNotMatch(text,/Gross margin|%|Production cost|FCFA|XAF/);
 const restricted=mod.exports.render('Mobile',{rows:[{item:product,variant:{size:'box'},group:'Biscuits'}],quantities:new Map()});assert.doesNotMatch(restricted,/Gross margin|600 FCFA/);
});
