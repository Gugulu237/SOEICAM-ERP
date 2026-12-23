import test from 'node:test';
import assert from 'node:assert/strict';
import {trackActiveTab} from '../src/lib/tab-indicator.js';

function tabStrip(motionAllowed) {
  const listBox = {left:30,top:100};
  const tabs = [{x:0,width:100}, {x:100,width:160}, {x:260,width:85}].map(bounds=>({
    bounds,
    getClientRects:()=>[bounds],
    getBoundingClientRect:()=>({left:listBox.left+bounds.x-list.scrollLeft, width:bounds.width, bottom:listBox.top+44}),
  }));
  const values = {};
  const scrolls = [];
  let selected = 0, resize, mutation, resizeStopped = false, mutationStopped = false;
  const list = {
    ownerDocument:{defaultView:{
      matchMedia:()=>({matches:motionAllowed}),
      ResizeObserver:class {constructor(fn){resize=fn;} observe(){} disconnect(){resizeStopped=true;}},
      MutationObserver:class {constructor(fn){mutation=fn;} observe(){} disconnect(){mutationStopped=true;}},
    }},
    dataset:{}, style:{setProperty:(key,value)=>{values[key]=value;}},
    scrollWidth:345, clientWidth:185, clientLeft:0, clientTop:0, scrollTop:0, scrollLeft:0,
    getAttribute:()=>null, getBoundingClientRect:()=>listBox,
    querySelector:()=>tabs[selected], querySelectorAll:()=>tabs,
    scrollBy:options=>{scrolls.push(options);list.scrollLeft+=options.left;},
  };
  const stop=trackActiveTab(list);
  return {tabs,values,list,scrolls,resize:()=>resize(),select(index){selected=index;mutation([{type:'attributes'}]);},
    close(){resizeStopped=false;stop();assert.ok(resizeStopped && mutationStopped);}};
}

for(const motionAllowed of [true,false]){
  test('active marker follows translated tab widths and scrolls a clipped tab with motion '+(motionAllowed?'on':'off'),()=>{
    const strip=tabStrip(motionAllowed);
    try{
      assert.equal(strip.list.dataset.indicatorReady,'true');
      assert.deepEqual(strip.values,{'--tab-left':'12px','--tab-top':'41px','--tab-width':'76px'});
      strip.select(2);
      assert.deepEqual(strip.scrolls,[{left:160,behavior:motionAllowed?'smooth':'instant'}]);
      assert.equal(strip.values['--tab-left'],'272px');
      strip.tabs[2].bounds.width=80;
      strip.resize();
      assert.equal(strip.values['--tab-width'],'56px');
      assert.equal(strip.scrolls.length,1);
      strip.select(0);
      assert.equal(strip.list.scrollLeft,0);
      strip.select(-1);
      assert.equal(strip.list.dataset.indicatorReady,undefined);
    }finally{strip.close();}
  });
}
