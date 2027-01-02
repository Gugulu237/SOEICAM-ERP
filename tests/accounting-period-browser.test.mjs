import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import tailwindConfig from '../tailwind.config.js';

const browser = process.env.ACCOUNTING_TEST_CHROME;
const fixture = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import Picker from './src/components/accounting/AccountingPeriodPicker';
import FinancePeriodControls from './src/components/accounting/FinancePeriodControls';
import {setLanguage} from './src/lib/i18n';
setLanguage('fr');
function Report() {
  const [range,apply] = useState({from:'2026-11-04',to:'2026-12-03'});
  const [valid,setValid] = useState(true);
  return <main className="p-4"><FinancePeriodControls phone={innerWidth<640} valid={valid} label={range.from+' – '+range.to} className="rounded-xl border p-3"><Picker {...range} allowOpen idPrefix="period" onChange={apply} onValidityChange={setValid}/>
    <button id="export" type="button" className="min-h-11" disabled={!valid}>Exporter</button></FinancePeriodControls></main>;
}
function measure() {
  const controls=[...document.querySelectorAll('button,input')];
  const clipped=controls.flatMap(el=>{
    const box=el.getBoundingClientRect();
    if (box.left>=0 && box.right<=innerWidth+1 && box.height>=44 && el.scrollWidth<=el.clientWidth+1) return [];
    return [{control:el.id||el.getAttribute('aria-label')||el.textContent,left:box.left,right:box.right,height:box.height,content:el.scrollWidth,available:el.clientWidth}];
  });
  return {fit:!clipped.length && document.documentElement.scrollWidth<=innerWidth,clipped,dates:[...document.querySelectorAll('time')].map(el=>el.dateTime),
    inputWidths:[...document.querySelectorAll('input')].map(el=>el.getBoundingClientRect().width)};
}
try {
  flushSync(()=>createRoot(document.getElementById('app')).render(<Report/>));
  const disclosure=document.querySelector('details');
  const startsCollapsed=disclosure && !disclosure.open && disclosure.querySelector('summary').textContent.includes('2026-11-04');
  if(disclosure)disclosure.querySelector('summary').click();
  const choices=document.querySelectorAll('button[aria-pressed]');
  const custom=measure();
  flushSync(()=>document.querySelector('[aria-label="Période précédente"]').click());
  const previous=measure();
  flushSync(()=>document.querySelector('[aria-label="Période suivante"]').click());
  const start=document.getElementById('period-from');
  flushSync(()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(start,'2027-01-01');
    start.dispatchEvent(new Event('input',{bubbles:true}));
  });
  const staleExportBlocked=document.getElementById('export').disabled;
  flushSync(()=>choices[1].click());
  const year=measure(), yearChoices=document.getElementById('period-year').list.options.length;
  flushSync(()=>choices[0].click());
  const month=measure();
  flushSync(()=>[...document.querySelectorAll('button')].find(button=>button.textContent==='Mois dernier').click());
  const shortcut=measure(),exportRestored=!document.getElementById('export').disabled;
  parent.postMessage({width:innerWidth,startsCollapsed,custom,previous,month,year,yearChoices,shortcut,staleExportBlocked,exportRestored},'*');
} catch(error) { parent.postMessage({width:innerWidth,error:error.message},'*'); }
`;

test('Accounting period inputs fit 320px and 360px phones and desktop and show the applied dates', {skip:!browser}, async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'soeicam-period-ui-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const bundle=await build({stdin:{contents:fixture,loader:'jsx',resolveDir:process.cwd()},platform:'browser',jsx:'automatic',bundle:true,minify:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
  const css=await readFile('src/index.css','utf8');
  const files=['src/components/accounting/AccountingPeriodPicker.jsx','src/components/accounting/FinancePeriodControls.jsx','src/components/ui/input.jsx'];
  const tailwind=await postcss([tailwindcss({...tailwindConfig,content:[...files,{raw:fixture}]})]).process(css.replace(/^@import .*$/gm,''),{from:undefined});
  const styles=await Promise.all(['src/mobile-sleek.css','src/erp-design-system.css','src/components/accounting/mobile/accounting-mobile.css'].map(file=>readFile(file,'utf8')));
  const frame='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src file:; style-src file:"><link rel="stylesheet" href="fixture.css"><div id="app"></div><script src="fixture.js"></script>';
  const host=`<!doctype html><output id="result"></output><script>
    const frames=[320,360,1024].map(width=>{const el=document.createElement('iframe');el.width=width;el.height=800;el.style.border='0';el.src='frame.html';return el;});
    const results=[];
    addEventListener('message',e=>{if(!frames.some(f=>f.contentWindow===e.source))return;results.push(e.data);if(results.length===frames.length)document.getElementById('result').textContent=JSON.stringify(results);});
    document.body.append(...frames);
  </script>`;
  await Promise.all([['fixture.js',bundle.outputFiles[0].text],['fixture.css',[tailwind.css,...styles].join('\n')],['frame.html',frame],['index.html',host]].map(([name,data])=>writeFile(path.join(dir,name),data)));
  const args=['--headless','--disable-gpu','--disable-background-networking','--disable-sync','--disable-component-update','--disable-extensions','--no-first-run','--no-default-browser-check',
    '--host-resolver-rules=MAP * ~NOTFOUND','--proxy-server=http://127.0.0.1:9','--user-data-dir='+path.join(dir,'profile'),'--virtual-time-budget=6000','--dump-dom'];
  if(process.getuid?.()===0)args.push('--no-sandbox');
  const {stdout}=await promisify(execFile)(browser,[...args,pathToFileURL(path.join(dir,'index.html')).href],{windowsHide:true,timeout:60000,maxBuffer:2e6});
  const json=stdout.match(/<output id="result">([^<]+)<\/output>/)?.[1];
  assert.ok(json,'All isolated report frames must render and return measurements.');
  const results=JSON.parse(json);
  assert.deepEqual(results.map(row=>row.width).sort((a,b)=>a-b),[320,360,1024]);
  for(const row of results){
    assert.ifError(row.error);
    assert.equal(Boolean(row.startsCollapsed),row.width<640);
    for(const mode of ['custom','year','month','shortcut']) assert.ok(row[mode].fit,JSON.stringify({width:row.width,mode,...row[mode]}));
    assert.ok(row.custom.inputWidths.every(width=>width>=159));
    assert.deepEqual(row.custom.dates,['2026-11-04','2026-12-03']);
    assert.deepEqual(row.previous.dates,['2026-10-05','2026-11-03']);
    assert.equal(row.staleExportBlocked,true);
    assert.equal(row.exportRestored,true);
    assert.deepEqual(row.year.dates,['2026-01-01','2026-12-31']);
    assert.ok(row.yearChoices>=7);
    assert.deepEqual(row.month.dates,['2026-12-01','2026-12-31']);
  }
});
