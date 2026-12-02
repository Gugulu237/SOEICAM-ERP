import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {hookRuntime} from './helpers/commercial-ui.mjs';
const require=createRequire(import.meta.url);let compiled;
async function renderer(){
  if(compiled)return compiled;
  const output=await build({stdin:{contents:"import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Run from './src/components/assets/DepreciationRunDialog.jsx';import Plan from './src/components/assets/AssetPlanDialog.jsx';import Statements from './src/views/FinancialStatements.jsx';import Status from './src/components/assets/DepreciationStatus.jsx';export const render=(kind,props)=>renderToStaticMarkup(React.createElement({run:Run,plan:Plan,statements:Statements,status:Status}[kind],props));",resolveDir:process.cwd(),loader:'jsx'},bundle:true,jsx:'automatic',platform:'node',format:'cjs',write:false,plugins:[{name:'asset-ui',setup(b){
    const components=/(DepreciationRunDialog|AssetPlanDialog|DepreciationRateFields|FinancialStatements)\.jsx$/;
    b.onResolve({filter:/^react$/},a=>components.test(a.importer)?{path:a.importer,namespace:'hooks'}:undefined);
    b.onLoad({filter:/.*/,namespace:'hooks'},({path:key})=>({contents:'import React from '+JSON.stringify(require.resolve('react'))+';export default React;const key='+JSON.stringify(key)+';export const useState=v=>globalThis.__assetUI.state(key,v),useRef=v=>globalThis.__assetUI.ref(key,v),useEffect=(f,d)=>globalThis.__assetUI.effect(key,f,d),useMemo=f=>f();',resolveDir:process.cwd()}));
    b.onResolve({filter:/^react\/jsx-runtime$/},a=>components.test(a.importer)?{path:'jsx',namespace:'capture'}:undefined);
    b.onLoad({filter:/.*/,namespace:'capture'},()=>({contents:'import {jsx as x,jsxs as xs,Fragment} from '+JSON.stringify(require.resolve('react/jsx-runtime'))+';export {Fragment};export const jsx=(tag,p,key)=>{if(typeof tag==="string")globalThis.__assetUI.capture(tag,p,p?.children);return x(tag,p,key);};export const jsxs=(tag,p,key)=>{if(typeof tag==="string")globalThis.__assetUI.capture(tag,p,p?.children);return xs(tag,p,key);};',resolveDir:process.cwd()}));
    const mocks={
      '@/lib/assets':"export const assetAction=b=>globalThis.__assetUI.request(b),runDepreciation=b=>globalThis.__assetUI.post(b);",
      '@/lib/localization':'export const useLocaleRender=()=>{};',
      '@/lib/asset-depreciation-client':'export const syncAssetDepreciation=()=>globalThis.__assetUI.sync();',
      '@/api/erpClient':'export const erp={entities:{Account:"accounts",JournalEntry:"journals",JournalLine:"lines",PostingRule:"rules"}};export const invalidateERPReads=()=>globalThis.__assetUI.invalidate?.();',
      '@/lib/field-pos':'export const readAll=entity=>globalThis.__assetUI.read(entity);',
      '@/hooks/useCurrentUser':'export const useCurrentUser=()=>({isAdmin:true});',
      '@/lib/router':"import React from 'react';export const useNavigate=()=>()=>{},useSearchParams=()=>[new URLSearchParams(),()=>{}];export const Link=({to,children,...p})=>React.createElement('a',{href:to,...p},children);",
      '@/components/ui/input':"import React from 'react';export const Input=p=>{globalThis.__assetUI.capture('input',p);return React.createElement('input',p);};",
      '@/components/ui/button':"import React from 'react';export const Button=({children,variant,...p})=>{globalThis.__assetUI.capture('button',p,children);return React.createElement('button',p,children);};",
      '@/components/ui/dialog':"import React from 'react';export const Dialog=({children})=>React.createElement('div',null,children),DialogContent=Dialog,DialogHeader=Dialog,DialogTitle=Dialog,DialogFooter=Dialog,DialogDescription=Dialog;",
      '@/components/ui/tabs':"import React from 'react';export const Tabs=({children})=>React.createElement('div',null,children),TabsList=Tabs,TabsContent=Tabs,TabsTrigger=Tabs;",
      '@/components/accounting/AccountAssetDialog':"export default p=>{globalThis.__assetUI.linking=p;return 'Existing cost setup';};",
      '@/components/ui/use-toast':'export const useToast=()=>({toast:()=>{}});',
      './AssetDialog':'export const AccountSelect=()=>null;',
      '@/components/shared/PageHeader':'export default ()=>null;',
      '@/components/accounting/IncomeStatement':"import React from 'react';export default p=>{globalThis.__assetUI.statement=p;return React.createElement('p',null,'Loaded income statement');};",
      '@/components/accounting/BalanceSheet':'export default ()=>null;',
      '@/components/accounting/CashFlowStatement':'export default ()=>null;'
    };
    b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'leaf'}:undefined);
    b.onLoad({filter:/.*/,namespace:'leaf'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));
  }}]});const m={exports:{}};new Function('require','module','exports',output.outputFiles[0].text)(require,m,m.exports);compiled=m.exports.render;return compiled;
}
const chart=[
  {id:'costs',account_number:'6940',account_type:'expense',normal_balance:'debit'},
  {id:'contra',account_number:'1590',account_type:'asset',normal_balance:'credit'},
  {id:'other',account_number:'2190',account_type:'asset',normal_balance:'credit'}
];
const asset={expense_account_id:'costs',accum_dep_account_id:'contra',id:'machine',name:'Machine',acquisition_date:'2020-01-01',in_service_date:'2020-01-01',acquisition_cost:1000,salvage_value:100,useful_life_months:60,depreciation_method:'straight_line',status:'active',accumulated_depreciation:0,asset_revision:1};
const field=(r,id)=>r.controls.find(c=>c.id===id);
const button=(r,label)=>r.buttons.find(b=>b.label===label);
const checkbox=(r,index)=>r.controls.filter(c=>c.type==='checkbox')[index];

test('selecting an asset scopes preview and posting and discards a stale bulk preview',async()=>{
  const render=await renderer(),r=hookRuntime(),requests=[],posts=[];globalThis.__assetUI=r;
  const assets=[asset,{...asset,id:'fridge',name:'Fridge'}];
  let finishBulk,done=0;
  r.request=async body=>{
    requests.push(body);
    if(!body.assetId)return new Promise(resolve=>{finishBulk=resolve;});
    return {token:'fridge-preview',rows:[{asset_id:'fridge',asset_name:'Fridge',month:body.month,amount:150}],total:150,issues:[]};
  };
  r.post=async body=>{posts.push(body);return {posted:1,total:150};};
  const draw=()=>{r.beforeRender();return render('run',{assets,accounts:chart,onDone(){done++;},onClose(){}});};
  try{
    draw();await r.flush();assert.equal(requests.length,0);
    field(r,'depreciation-asset').onChange({target:{value:'*'}});draw();await r.flush();
    field(r,'depreciation-asset').onChange({target:{value:'fridge'}});draw();await r.flush();finishBulk({token:'old',rows:[],total:0,issues:['Other asset needs attention']});await r.flush();
    const html=draw();assert.match(html,/150 FCFA/);assert.doesNotMatch(html,/Other asset needs attention/);
    const submit=button(r,'Post depreciation');await Promise.all([submit.onClick(),submit.onClick()]);
    assert.equal(requests.length,2);assert.equal(requests[1].assetId,'fridge');assert.equal(done,1);
    assert.equal(posts.length,1);assert.equal(posts[0].assetId,'fridge');assert.equal(posts[0].previewToken,'fridge-preview');
  }finally{r.cleanup();delete globalThis.__assetUI;}
});

test('unregistered capitalized costs can be selected and linked from the primary depreciation picker',async()=>{
  const render=await renderer(),r=hookRuntime(),requests=[];globalThis.__assetUI=r;
  const ledgerAccount={id:'coolers',account_number:'2450',name:'Coolers'};
  const props={assets:[asset],accounts:chart,reconciliation:{rows:[{kind:'gross_cost',account:ledgerAccount,can_review_registration:true,unassigned_value:320000}]},
    onPlanSaved(){props.assets=[asset,{...asset,id:'registered',name:'Cooler'}];}};
  r.request=async body=>{requests.push(body);return {token:'empty',rows:[],issues:[],total:0};};
  const draw=()=>{r.beforeRender();return render('run',props);};
  try{
    assert.match(draw(),/2450.*Coolers.*320,000 FCFA/);await r.flush();assert.equal(requests.length,0);
    field(r,'depreciation-asset').onChange({target:{value:'account:coolers'}});assert.match(draw(),/Existing cost setup/);
    assert.equal(r.linking.account.id,'coolers');assert.equal(r.linking.initialAdding,true);
    r.linking.onRegistered({id:'registered'});draw();await r.flush();draw();
    assert.equal(field(r,'depreciation-asset').value,'registered');assert.equal(requests[0].assetId,'registered');
  }finally{r.cleanup();delete globalThis.__assetUI;}
});

test('an incomplete schedule accepts an annual rate and shows catch-up before enabling automatic posting',async()=>{
  const render=await renderer(),r=hookRuntime();globalThis.__assetUI=r;let saved;
  r.request=async body=>{saved=body;return {};};
  const incomplete={...asset,useful_life_months:undefined,depreciation_method:'none'};
  const draw=()=>{r.beforeRender();return render('plan',{asset:incomplete,accounts:chart,onDone(){}});};
  try{
    draw();assert.equal(field(r,'asset-annual-rate').value,'');assert.equal(button(r,'Save schedule').disabled,true);
    field(r,'asset-annual-rate').onChange({target:{value:'20'}});draw();checkbox(r,0).onChange({target:{checked:true}});
    assert.match(draw(),/60 unposted months, totaling 900 FCFA/);await button(r,'Save schedule').onClick();
    assert.equal(saved.changeSchedule,true);assert.equal(saved.automaticDepreciationEnabled,true);
  }finally{r.cleanup();delete globalThis.__assetUI;}
});

test('enabling automatic posting shows overdue total and preserves the existing schedule',async()=>{
  const render=await renderer(),r=hookRuntime(),calls=[];globalThis.__assetUI=r;let release,done=0;r.request=b=>{calls.push(b);return new Promise(resolve=>{release=resolve;});};
  const draw=()=>{r.beforeRender();return render('plan',{asset,accounts:chart,onClose(){},onDone(){done++;}});};
  try{draw();assert.equal(checkbox(r,0).checked,false);assert.equal(field(r,'asset-annual-rate').value,20);checkbox(r,0).onChange({target:{checked:true}});assert.match(draw(),/60 unposted months/);const first=button(r,'Save schedule').onClick();await button(r,'Save schedule').onClick();assert.equal(calls.length,1);assert.equal(calls[0].changeSchedule,false);assert.equal(calls[0].automaticDepreciationEnabled,true);release({});await first;assert.equal(done,1);}finally{r.cleanup();delete globalThis.__assetUI;}
});

test('changing to an annual percentage previews the flat monthly charge and retains values on a failed save',async()=>{
  const render=await renderer(),r=hookRuntime(),calls=[];globalThis.__assetUI=r;r.request=async b=>{calls.push(b);throw Error('Connection interrupted');};
  const draw=()=>{r.beforeRender();return render('plan',{asset,accounts:chart,onClose(){},onDone(){}});};
  try{draw();field(r,'asset-annual-rate').onChange({target:{value:'24'}});assert.match(draw(),/18 FCFA/);await button(r,'Save schedule').onClick();assert.match(draw(),/Connection interrupted/);assert.equal(field(r,'asset-annual-rate').value,'24');assert.equal(calls[0].rateMode,'rate');assert.equal(calls[0].annualRate,'24');assert.equal(calls[0].accumAccountId,'contra');assert.equal(calls[0].expenseAccountId,'costs');assert.equal(calls[0].changeSchedule,true);}finally{r.cleanup();delete globalThis.__assetUI;}
});

test('financial statements wait for depreciation posting before reading journal balances and fail visibly',async()=>{
  const render=await renderer(),r=hookRuntime(),calls=[];globalThis.__assetUI=r;const previousWindow=globalThis.window;globalThis.window={addEventListener(){},removeEventListener(){}};
  let release;r.sync=()=>{calls.push('sync');return new Promise(resolve=>{release=resolve;});};r.read=async name=>{calls.push(name);return [];};
  const draw=()=>{r.beforeRender();return render('statements',{});};
  try{draw();await r.flush();assert.deepEqual(calls,['sync']);assert.match(draw(),/Loading statements/);release({through:'2020-01',pending_count:0,pending_total:0,issues:[]});await r.flush();draw();assert.deepEqual(calls,['sync','accounts','journals','lines','rules']);assert.equal(r.statement.depreciation.through,'2020-01');r.sync=async()=>{throw Error('Depreciation check unavailable');};button(r,'Refresh').onClick();draw();await r.flush();const failed=draw();assert.match(failed,/Depreciation check unavailable/);assert.doesNotMatch(failed,/Loaded income statement/);}finally{r.cleanup();globalThis.window=previousWindow;delete globalThis.__assetUI;}
});

test('unposted depreciation and locked-period failures are visible to report readers',async()=>{
  const render=await renderer(),r=hookRuntime();globalThis.__assetUI=r;
  try{r.beforeRender();const html=render('status',{status:{through:'2020-02',pending_count:1,pending_total:300,manual_count:0,issues:[{asset_id:'machine',asset_name:'Machine',message:'Accounting period February is locked'}]},canManage:false});assert.match(html,/not yet deducted from profit/);assert.match(html,/February is locked/);assert.doesNotMatch(html,/href=/);}finally{r.cleanup();delete globalThis.__assetUI;}
});

test('export refresh checks saved depreciation again, clears cached reads, and calculates the captured period from the new ledger',async()=>{
  const render=await renderer(),r=hookRuntime(),calls=[],previousWindow=globalThis.window;globalThis.__assetUI=r;globalThis.window={addEventListener(){},removeEventListener(){}};
  const data={accounts:[{id:'cost',account_number:'6100',name:'Depreciation',account_type:'expense',normal_balance:'debit'},{id:'accum',account_number:'2800',name:'Accumulated depreciation',account_type:'asset',normal_balance:'credit'}],journals:[],lines:[],rules:[]};
  r.sync=async(...args)=>{calls.push(['sync',args]);return {through:'2026-10',pending_total:0,issues:[]};};r.invalidate=()=>calls.push(['invalidate']);r.read=async name=>{calls.push([name]);return structuredClone(data[name]);};
  const draw=()=>{r.beforeRender();return render('statements',{});};
  try{
    draw();await r.flush();draw();calls.length=0;
    let finish;r.sync=(...args)=>{calls.push(['sync',args]);return new Promise(resolve=>{finish=resolve;});};
    const loading=r.statement.refreshStatement({fromDate:'2026-10-01',toDate:'2026-10-31'});
    assert.deepEqual(calls,[['sync',[]]]);
    data.journals.push({id:'october',entry_date:'2026-10-31',status:'posted',total_debit:30,total_credit:30},{id:'later',entry_date:'2026-11-30',status:'posted',total_debit:90,total_credit:90});
    for(const [id,amount] of [['october',30],['later',90]])data.lines.push({id:id+'-d',journal_id:id,account_id:'cost',debit:amount},{id:id+'-c',journal_id:id,account_id:'accum',credit:amount});
    finish({through:'2026-10',pending_total:5,issues:[{asset_name:'Printer',message:'Accounting period September is locked'}]});
    const snapshot=await loading;
    assert.deepEqual(calls,[['sync',[]],['invalidate'],['accounts'],['journals'],['lines'],['rules']]);
    assert.equal(snapshot.activity.cost.period,30);assert.equal(snapshot.depreciation.pending_total,5);assert.match(snapshot.depreciation.issues[0].message,/locked/);
    calls.length=0;r.sync=async()=>{calls.push(['sync']);throw Error('Monthly check unavailable');};
    await assert.rejects(r.statement.refreshStatement({fromDate:'2026-10-01',toDate:'2026-10-31'}),/Monthly check unavailable/);assert.deepEqual(calls,[['sync']]);
    r.sync=async()=>({through:'2026-10',pending_total:0,issues:[]});data.lines.pop();
    await assert.rejects(r.statement.refreshStatement({fromDate:'2026-11-01',toDate:'2026-11-30'}),/incomplete or does not balance/);
  }finally{r.cleanup();globalThis.window=previousWindow;delete globalThis.__assetUI;}
});
