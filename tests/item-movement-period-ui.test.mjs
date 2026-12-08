import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require=createRequire(import.meta.url);

test('the phone item history applies the period before paging without changing live lots',async()=>{
  const output=await build({stdin:{contents:`
    import React from 'react';
    import {renderToStaticMarkup} from 'react-dom/server';
    import Overview from './src/components/items/MobileItemOverview.jsx';
    const item={id:'cup',name:'YOLA cup',inventory_type:'packaging'};
    export const draw=()=>renderToStaticMarkup(<Overview item={item} form={item} quantity={90}/>);
  `,loader:'jsx',resolveDir:process.cwd()},bundle:true,format:'cjs',platform:'node',write:false,plugins:[{name:'item-history',setup(builder){
    const sources={
      react:`import React from ${JSON.stringify(require.resolve('react'))};export default React;
        export const useState=v=>globalThis.itemHistory.state('item',v),useEffect=(f,d)=>globalThis.itemHistory.effect('item',f,d);`,
      '@/api/erpClient':'export const erp={entities:{StockMovement:{filter:(...args)=>globalThis.itemHistory.movements(...args)},StockBalance:{filter:async()=>[{id:"lot",lot_number:"LIVE-LOT",quantity:90}]}}};',
      '@/lib/router':'export const useNavigate=()=>()=>{};',
      '@/components/accounting/AccountingPeriodPicker':'export default props=>{globalThis.itemHistory.pick=props.onChange;return null;};',
      '@/components/ui/button':'export const Button=({children,...props})=>{globalThis.itemHistory.capture("button",props,children);return children;};',
    };
    builder.onResolve({filter:/.*/},args=>args.importer.endsWith('MobileItemOverview.jsx')&&Object.hasOwn(sources,args.path)?{path:args.path,namespace:'mock'}:undefined);
    builder.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:sources[args.path],resolveDir:process.cwd()}));
  }}]});
  const module={exports:{}};
  new Function('require','module','exports',output.outputFiles[0].text)(require,module,module.exports);
  const fixture=hookRuntime(),calls=[];
  const data=Array.from({length:12},(_,i)=>({id:'dec-'+i,reference:'December entry '+i,movement_date:'2026-12-01',quantity:1}));
  data.push({id:'nov',reference:'Older product movement',movement_date:'2026-11-10',quantity:2});
  fixture.movements=async(query,sort,limit,skip)=>{
    calls.push({query,sort,skip});
    const matches=data.filter(row=>!query.movement_date||row.movement_date>=query.movement_date.$gte&&row.movement_date<=query.movement_date.$lte);
    return matches.slice(skip,skip+limit);
  };
  globalThis.itemHistory=fixture;
  const draw=()=>{fixture.beforeRender();return module.exports.draw();};
  try{
    draw();await fixture.flush();assert.doesNotMatch(draw(),/Older product movement/);
    fixture.buttons.find(button=>button.label==='Next').onClick();draw();await fixture.flush();
    assert.match(draw(),/Older product movement/);assert.equal(calls.at(-1).skip,10);
    fixture.pick({from:'2026-11-01',to:'2026-11-30'});draw();await fixture.flush();
    const screen=draw();
    assert.match(screen,/Older product movement/);assert.match(screen,/LIVE-LOT/);assert.doesNotMatch(screen,/December entry/);
    assert.deepEqual(calls.at(-1),{query:{product_id:'cup',movement_date:{$gte:'2026-11-01',$lte:'2026-11-30'}},sort:'-movement_date',skip:0});
  }finally{fixture.cleanup();delete globalThis.itemHistory;}
});
