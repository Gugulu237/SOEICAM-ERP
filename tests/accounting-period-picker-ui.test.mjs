import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {hookRuntime} from './helpers/commercial-ui.mjs';
import {businessDate} from '../src/lib/business-date.js';
import {accountingPeriodRange} from '../src/lib/accounting-period.js';

const require=createRequire(import.meta.url);
const component='src/components/accounting/AccountingPeriodPicker.jsx';
const {outputFiles}=await build({entryPoints:[component],bundle:true,format:'cjs',platform:'node',jsx:'transform',write:false,plugins:[{
  name:'period-picker-ui',
  setup(b){
    const mocks={
      react:`import React from ${JSON.stringify(require.resolve('react'))};export default React;export const useId=()=>'period',useState=v=>globalThis.__periodUI.state('picker',v),useEffect=(fn,deps)=>globalThis.__periodUI.effect('picker',fn,deps);`,
      '@/components/ui/input':"export const Input='input';",
      '@/lib/localization':"export const useLocaleRender=()=>{};"
    };
    b.onResolve({filter:/.*/},a=>a.importer.endsWith('AccountingPeriodPicker.jsx') && Object.hasOwn(mocks,a.path) ? {path:a.path,namespace:'period-ui'} : undefined);
    b.onLoad({filter:/.*/,namespace:'period-ui'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));
  }
}]});
const compiled={exports:{}};
new Function('require','module','exports',outputFiles[0].text)(require,compiled,compiled.exports);
const Picker=compiled.exports.default;

function screen(initial){
  const runtime=hookRuntime(),calls=[];
  const props={...initial,onChange(range){calls.push(range);Object.assign(props,range);}};
  function draw(){
    globalThis.__periodUI=runtime;runtime.beforeRender();
    const nodes=[];
    function walk(node){
      if(Array.isArray(node)){node.forEach(walk);return;}
      if(!node?.props)return;
      nodes.push(node);
      walk(node.props.children);
    }
    walk(Picker(props));return nodes;
  }
  const find=(type,check)=>draw().find(node=>node.type===type && check(node.props))?.props;
  const button=name=>find('button',p=>p.children===name || p['aria-label']===name);
  const input=id=>find('input',p=>p.id==='period-'+id);
  return {calls,props,draw,button,input,flush:()=>runtime.flush(),click:name=>button(name).onClick(),enter:(id,value,badInput=false)=>input(id).onChange({target:{value,validity:{badInput}}}),
    dates:()=>draw().filter(node=>node.type==='time').map(node=>node.props.dateTime),invalid:()=>!!draw().find(node=>node.props.role==='alert')};
}
test.afterEach(()=>{delete globalThis.__periodUI;});

test('quick periods apply current dates from any mode and cancel incomplete drafts',async()=>{
  const valid=[],today=businessDate();
  const s=screen({from:'2020-06-01',to:'2020-06-30',onValidityChange:v=>valid.push(v)});
  s.click('Custom');s.enter('to','');
  assert.equal(valid.at(-1),false);assert.equal(s.calls.length,0);
  s.click('This month');assert.deepEqual(s.calls.at(-1),accountingPeriodRange({mode:'month',month:today.slice(0,7)}));
  assert.equal(valid.at(-1),true);
  s.click('Last month');
  const last=new Date(today.slice(0,7)+'-01T12:00:00Z');last.setUTCDate(0);
  assert.deepEqual(s.calls.at(-1),accountingPeriodRange({mode:'month',month:last.toISOString().slice(0,7)}));
  s.click('This year');assert.deepEqual(s.calls.at(-1),accountingPeriodRange({mode:'year',year:today.slice(0,4)}));
  s.enter('year','20');assert.equal(valid.at(-1),false);
  Object.assign(s.props,{from:'2023-02-01',to:'2023-02-28'});s.draw();await s.flush();
  assert.equal(valid.at(-1),true);assert.equal(s.button('Month')['aria-pressed'],true);
});

test('inclusive custom periods move as a unit and partially typed dates never clear an open register',()=>{
  const s=screen({from:'2024-02-28',to:'2024-03-01',allowOpen:true});
  s.click('Previous period');assert.deepEqual(s.calls.at(-1),{from:'2024-02-25',to:'2024-02-27'});
  s.click('Next period');assert.deepEqual(s.calls.at(-1),{from:'2024-02-28',to:'2024-03-01'});
  const count=s.calls.length;
  s.enter('from','',true);assert.equal(s.invalid(),true);s.enter('to','2024-03-02');
  assert.equal(s.invalid(),true);assert.equal(s.calls.length,count);
  s.enter('from','',false);assert.deepEqual(s.calls.at(-1),{from:'',to:'2024-03-02'});
  assert.equal(s.button('Previous period'),undefined);
  s.click('All dates');assert.deepEqual(s.calls.at(-1),{from:'',to:''});
});

test('retains the original to-date range until a month or year is chosen and steps across calendar boundaries',()=>{
  const s=screen({from:'2026-01-01',to:'2026-12-03'});
  assert.equal(s.button('Custom')['aria-pressed'],true);
  assert.deepEqual(s.dates(),['2026-01-01','2026-12-03']);
  assert.equal(s.calls.length,0);
  s.click('Month');assert.deepEqual(s.calls.at(-1),{from:'2026-12-01',to:'2026-12-31'});
  s.click('Next month');assert.deepEqual(s.dates(),['2027-01-01','2027-01-31']);
  s.enter('month','2024-02');assert.deepEqual(s.dates(),['2024-02-01','2024-02-29']);
  s.click('Year');assert.deepEqual(s.dates(),['2024-01-01','2024-12-31']);
  s.click('Previous year');assert.deepEqual(s.dates(),['2023-01-01','2023-12-31']);
  s.enter('year','20');assert.equal(s.invalid(),true);assert.deepEqual(s.dates(),['2023-01-01','2023-12-31']);
  s.enter('year','2010');assert.deepEqual(s.dates(),['2010-01-01','2010-12-31']);
  assert.equal(s.input('year').list,'period-years');
  const options=s.draw().filter(node=>node.type==='option').map(node=>node.props.value);
  assert.ok(options.includes('2010'));assert.ok(options.length>=7 && options.length<=8);
});

test('invalid or incomplete custom input keeps the applied report intact and permits fixing either endpoint first',()=>{
  const s=screen({from:'2024-02-01',to:'2024-02-29'});
  assert.equal(s.button('Month')['aria-pressed'],true);
  s.click('Custom');assert.equal(s.calls.length,0);
  s.enter('from','2025-01-01');assert.equal(s.input('from').value,'2025-01-01');assert.equal(s.invalid(),true);
  assert.deepEqual(s.dates(),['2024-02-01','2024-02-29']);assert.equal(s.calls.length,0);
  s.enter('to','2025-02-01');assert.equal(s.invalid(),false);
  assert.deepEqual(s.calls,[{from:'2025-01-01',to:'2025-02-01'}]);
  s.enter('to','');assert.equal(s.input('to').value,'');assert.equal(s.calls.length,1);
  Object.assign(s.props,{from:'2022-01-01',to:'2022-12-31'});assert.equal(s.button('Year')['aria-pressed'],true);
  assert.equal(s.invalid(),false);assert.deepEqual(s.dates(),['2022-01-01','2022-12-31']);
});

test('all dates and single-ended ranges remain available for registers with open boundaries',()=>{
  const s=screen({from:'',to:'',allowOpen:true});
  assert.equal(s.button('All dates')['aria-pressed'],true);assert.equal(s.calls.length,0);
  s.click('Custom');s.enter('from','2020-11-30');
  assert.deepEqual(s.calls.at(-1),{from:'2020-11-30',to:''});
  s.click('All dates');assert.deepEqual(s.calls.at(-1),{from:'',to:''});
  s.click('Custom');s.enter('to','2024-04-26');assert.deepEqual(s.dates(),['2024-04-26']);
  s.props.disabled=true;assert.equal(s.input('to').disabled,true);assert.equal(s.button('Month').disabled,true);
  const bounded=screen({from:'2026-11-01',to:'2026-11-30'});assert.equal(bounded.button('All dates'),undefined);
});

test('reports limited to completed days keep month/year selection and reject future custom dates',()=>{
  const s=screen({from:'2026-12-01',to:'2026-12-04',maxDate:'2026-12-04'});
  assert.equal(s.button('Month')['aria-pressed'],true);
  assert.equal(s.button('Next month').disabled,true);
  s.click('Previous month');assert.deepEqual(s.dates(),['2026-11-01','2026-11-30']);
  s.click('Next month');assert.deepEqual(s.dates(),['2026-12-01','2026-12-04']);
  s.click('Year');assert.deepEqual(s.dates(),['2026-01-01','2026-12-04']);
  assert.equal(s.button('Next year').disabled,true);
  s.click('Custom');s.enter('to','2026-12-05');
  assert.equal(s.invalid(),true);
  assert.deepEqual(s.dates(),['2026-01-01','2026-12-04']);
});
