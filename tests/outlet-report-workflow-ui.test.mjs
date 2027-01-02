import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require=createRequire(import.meta.url);
const output=await build({
  stdin:{resolveDir:process.cwd(),contents:`
    import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
    import Entry,{DailyReportFields} from './src/components/outlets/OutletDailyReportForm.jsx';
    import MobileHome from './src/components/home/HotesseHome.jsx';
    import Card from './src/components/outlets/OutletDailyReportCard.jsx';
    export const draw=(component,props)=>renderToStaticMarkup(React.createElement({entry:Entry,fields:DailyReportFields,card:Card,mobile:MobileHome}[component],props));`},
  bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'report-workflow',setup(b){
    b.onResolve({filter:/^react$/},a=>/(?:OutletDailyReport(?:Form|Card)|HotesseWorkspace|MobileHotesseHome)\.jsx$/.test(a.importer)?{path:a.importer,namespace:'report-hooks'}:undefined);
    b.onLoad({filter:/.*/,namespace:'report-hooks'},a=>({resolveDir:process.cwd(),contents:`
      import React from ${JSON.stringify(require.resolve('react'))};
      const state=()=>globalThis.__outletUi,scope=${JSON.stringify(a.path)};
      export default {...React,createElement:(tag,props,...children)=>{if(tag==='form')state().form=props;state().capture(tag,props,children);return React.createElement(tag,props,...children);}};
      export const useState=v=>state().state(scope,v),useRef=v=>state().ref(scope,v),useEffect=(fn,deps)=>state().effect(scope,fn,deps);`}));
    const mocks={
      '@/lib/router':"import React from 'react';export const useNavigate=()=>()=>{},useLocation=()=>({pathname:'/employee-dashboard'}),useSearchParams=()=>[new URLSearchParams(),()=>{}],Link=({to,children})=>React.createElement('a',{href:to},children);",
      '@/hooks/usePhoneLayout':'export const usePhoneLayout=()=>true;',
      '@/components/customers/GoogleCustomerMap':'export default ()=>null;',
      '@/lib/field-ops':"export const invokeFieldOps=async body=>({data:await globalThis.__outletUi.invoke(body)});export const uploadReceipt=async()=>'',receiptUrl=async()=>'',errorMessage=e=>e.message;",
      '@/components/ui/dialog':"import React from 'react';const Box=({children})=>React.createElement('div',{},children);export const Dialog=Box,DialogContent=Box,DialogHeader=Box,DialogDescription=Box,DialogTitle=Box;",
      '@/components/ui/button':"import React from 'react';export const Button=({children,...props})=>{globalThis.__outletUi.capture('button',props,[children]);return React.createElement('button',props,children);};",
      '@/components/ui/input':"import React from 'react';export const Input=props=>{globalThis.__outletUi.capture('input',props,[]);return React.createElement('input',props);};",
      '@/components/ui/textarea':"import React from 'react';export const Textarea=props=>{globalThis.__outletUi.areas.push(props);return React.createElement('textarea',props);};",
    };
    for(const key of Object.keys(mocks))b.onResolve({filter:new RegExp('^'+key+'$')},()=>({path:key,namespace:'report-ui'}));
    b.onLoad({filter:/.*/,namespace:'report-ui'},a=>({resolveDir:process.cwd(),contents:mocks[a.path]}));
  }}],
});
const mod={exports:{}};
new Function('require','module','exports',output.outputFiles[0].text)(require,mod,mod.exports);
function setup(t,component,props){
  const state=Object.assign(hookRuntime(),{requests:[],areas:[]});
  globalThis.__outletUi=state;
  t.after(()=>{state.cleanup();delete globalThis.__outletUi;});
  state.draw=()=>{state.beforeRender();state.areas=[];return mod.exports.draw(component,props);};
  state.invoke=async body=>{state.requests.push(body);return {report:{status:body.action==='saveOutletVisitDraft'?'draft':'submitted'}};};
  state.button=label=>state.buttons.find(b=>b.label===label);
  return state;
}
const point={id:'east',parent_customer_name:'Groupe',customer_name:'Retail East',name:'Main counter'};
const product={id:'cup',name:'Nature 250g',opening_quantity:20,today_sold_quantity:0,unit_of_measure:'ea',retail_price:500,price_source:'erp'};
const line={product_id:'cup',product_name:'Nature 250g',sold_quantity:4,quantity:16,damaged_quantity:0,observed_price:500,sales_value:2000};
const report={id:'report',report_type:'daily_sales',employee_id:'host',status:'returned',revision:3,return_reason:'Count the shelf again',location_id:'east',visit_date:'2026-12-20',sales_total:2000,lines:[line]};
const event=value=>({target:{value}});

test('selecting a branch and date loads its own deliveries and correctly locks another employee’s closing report',async t=>{
  const west={...point,id:'west',customer_name:'Retail West'};
  const s=setup(t,'entry',{location:point,locations:[point,west],today:'2026-12-21',onClose(){},onDone(){}});
  s.invoke=async body=>{
    s.requests.push(body);
    return {location:body.locationId==='east'?point:west,visitDate:body.visitDate,products:[product],locked:true};
  };
  assert.match(s.draw(),/Groupe \/ Retail East \/ Main counter/);
  await s.flush();assert.match(s.draw(),/Another hôtesse/);
  s.controls.find(c=>c.tag==='select').onChange(event('west'));
  s.controls.find(c=>c.type==='date').onChange(event('2026-12-20'));
  assert.match(s.draw(),/Loading report and deliveries/);
  await s.flush();assert.match(s.draw(),/Another hôtesse/);
  assert.deepEqual(s.requests.at(-1),{action:'prepareOutletVisit',locationId:'west',visitDate:'2026-12-20'});
  assert.equal(s.button('Save draft'),undefined);
});

test('a returned report retains its reason and version, allows an incomplete draft and safely retries submission',async t=>{
  const done=[];
  const s=setup(t,'fields',{location:point,products:[product],visitDate:'2026-12-20',snapshotKey:'stock',report,onDone:r=>done.push(r),onClose(){}});
  const first=s.draw();assert.match(first,/Count the shelf again/);assert.match(first,/ERP selling price/);
  const closing=()=>s.controls.find(c=>c.placeholder==='Count remaining');
  closing().onChange(event(''));s.draw();
  assert.equal(s.button('Submit daily report').disabled,true);
  await s.button('Save draft').onClick();
  const draft=s.requests.at(-1);assert.equal(draft.action,'saveOutletVisitDraft');assert.equal(draft.reportId,'report');assert.equal(draft.revision,3);assert.equal(draft.lines[0].quantity,'');
  s.draw();closing().onChange(event('16'));s.draw();
  let attempts=0;
  s.invoke=async body=>{s.requests.push(body);if(++attempts===1)throw Error('Connection lost');return {report:{status:'submitted'}};};
  await s.form.onSubmit({preventDefault(){}});await s.flush();
  assert.match(s.draw(),/Connection lost/);
  await s.form.onSubmit({preventDefault(){}});await s.flush();
  const submitted=s.requests.filter(r=>r.action==='submitOutletVisit');
  assert.equal(submitted.length,2);assert.equal(submitted[0].requestKey,submitted[1].requestKey);assert.notEqual(submitted[0].requestKey,draft.requestKey);
  assert.deepEqual(done.map(r=>r.status),['draft','submitted']);
});

test('management can compare audited values, confirm or return a submission with a reason and the viewed revision',async t=>{
  const returned=[],reviewed=[];
  const item={...report,status:'submitted',return_reason:'',revision_history:[{revision:2,at:'2026-12-21T09:00:00Z',actor_name:'Awa',to_status:'submitted',before:{lines:[{...line,sold_quantity:2}],sales_total:1000},after:{lines:[line],sales_total:2000}}]};
  const s=setup(t,'card',{report:item,onReview:async(...args)=>reviewed.push(args),onReturn:async(...args)=>returned.push(args)});
  s.draw();s.buttons.find(b=>b['aria-expanded']===false).onClick();
  const expanded=s.draw();assert.match(expanded,/Compare report values/);assert.match(expanded,/Awa/);
  assert.equal(s.button('Return for correction').disabled,true);
  s.areas[0].onChange(event('Check the stock count'));s.draw();
  await s.button('Return for correction').onClick();
  assert.deepEqual(returned[0].slice(0,3),['report','Check the stock count',3]);assert.match(returned[0][3],/^[a-f\d-]{36}$/);
  s.draw();await s.button('Confirm reported sales').onClick();
  assert.deepEqual(reviewed[0].slice(0,4),['report','',[],3]);assert.notEqual(returned[0][3],reviewed[0][4]);
});


test('the mobile dashboard primary action loads the same dated reporting endpoint and submits 30 of 48 cups',async t=>{
  const stocked={...product,opening_quantity:48};
  const s=setup(t,'mobile',{data:{date:'2026-12-20',employee:{id:'host',full_name:'Awa'},locations:[point],reports:[],outletProducts:{east:[stocked]}}});
  s.invoke=async body=>{
    s.requests.push(body);
    if(body.action==='prepareOutletVisit')return {location:point,visitDate:body.visitDate,products:[stocked],snapshotKey:'confirmed-delivery',report:null,
      deliveries:[{date:'2026-12-20',document_number:'SO-AKWA',lines:[{product_id:'cup',quantity:48,unit:'ea'}]}]};
    return {report:{status:'submitted'}};
  };
  s.draw();s.button('Record today’s sales at Groupe / Retail East / Main counter').onClick();s.draw();await s.flush();
  const markup=s.draw();
  assert.deepEqual(s.requests[0],{action:'prepareOutletVisit',locationId:'east',visitDate:'2026-12-20'});
  assert.match(markup,/SO-AKWA/);assert.match(markup,/Delivered to branch/);assert.match(markup,/Reported sold at branch/);assert.match(markup,/48 ea/);
  s.controls.find(c=>c.max===48&&c.required).onChange(event('30'));
  s.controls.find(c=>c.placeholder==='Count remaining').onChange(event('18'));
  s.draw();assert.equal(s.button('Submit daily report').disabled,false);
  await s.form.onSubmit({preventDefault(){}});await s.flush();
  const sent=s.requests.at(-1);
  assert.deepEqual([sent.action,sent.locationId,sent.visitDate,sent.snapshotKey],['submitOutletVisit','east','2026-12-20','confirmed-delivery']);
  assert.deepEqual(sent.lines.map(line=>[line.product_id,line.sold_quantity,line.quantity,line.observed_price]),[['cup','30','18',500]]);
  assert.match(s.draw(),/Daily report submitted for confirmation/);
});

test('mobile requires a branch choice and resumes the selected returned report even when closing stock is already recorded',async t=>{
  const second={id:'south',customer_name:'MAHIMA',name:'Jouvence',daily_report_submitted:true};
  const closed={id:'closed',customer_name:'MAHIMA',name:'Coron',daily_report_submitted:true};
  const own={...report,location_id:second.id};
  const s=setup(t,'mobile',{data:{date:report.visit_date,employee:{id:'host'},locations:[point,second,closed],reports:[own],
    outletProducts:{east:[product],south:[product],closed:[product]}}});
  s.invoke=async body=>{s.requests.push(body);return {location:second,visitDate:report.visit_date,products:[product],snapshotKey:'saved',report:own};};
  const home=s.draw();
  assert.match(home,/Choose a branch to report sales/);
  await s.flush();assert.equal(s.requests.length,0);
  assert.ok(s.buttons.some(button=>button['aria-label']==='Record today’s sales at Groupe / Retail East / Main counter'));
  assert.ok(!s.buttons.some(button=>button['aria-label']?.includes('Coron')));
  s.buttons.find(button=>button['aria-label']==='Revise report at MAHIMA / Jouvence').onClick();
  s.draw();await s.flush();const form=s.draw();
  assert.deepEqual(s.requests,[{action:'prepareOutletVisit',locationId:'south',visitDate:own.visit_date,reportId:own.id}]);
  assert.match(form,/Count the shelf again/);
  assert.match(form,/<form[^>]*>[\s\S]*?<strong[^>]*>MAHIMA \/ Jouvence<\/strong>/);
  s.controls.find(c=>c.tag==='select'&&c.value==='south').onChange(event('east'));
  s.draw();await s.flush();assert.equal(s.requests.length,1);
});

test('mobile has a quiet completed state and excludes historical branches from the report action',async t=>{
  const completed={...report,status:'reviewed'};
  const pastBranch={...report,id:'old',location_id:'archived',location_name:'Archived counter',status:'draft'};
  const s=setup(t,'mobile',{data:{date:report.visit_date,employee:{id:'host'},locations:[{...point,daily_report_submitted:true}],
    reports:[completed,pastBranch],outletProducts:{east:[product]}}});
  const home=s.draw();await s.flush();
  assert.match(home,/No daily reports to complete today/);assert.doesNotMatch(home,/Choose a branch to report sales|Record today’s sales at|Archived counter/);
  assert.deepEqual(s.requests,[]);
});

test('an archived point reopens only the reporter’s original record and keeps unknown historical delivery quantities explicit',async t=>{
  const other={id:'other',name:'Currently assigned branch'};
  const s=setup(t,'entry',{location:point,locations:[other],initialDate:report.visit_date,today:'2026-12-21',initialReportId:report.id,archived:true,onClose(){},onDone(){}});
  s.invoke=async body=>{
    s.requests.push(body);
    return {location:point,visitDate:report.visit_date,products:[product],deliveries:[],historicalOnly:true,snapshotKey:'snapshot',report};
  };
  const loading=s.draw();
  assert.match(loading,/<fieldset disabled/);assert.doesNotMatch(loading,/Currently assigned branch/);
  await s.flush();const ready=s.draw();
  assert.deepEqual(s.requests,[{action:'prepareOutletVisit',locationId:point.id,visitDate:report.visit_date,reportId:report.id}]);
  assert.match(ready,/Count the shelf again/);assert.match(ready,/Quantity unavailable/);
  s.controls.find(c=>c.type==='date').onChange(event('2026-12-21'));s.draw();await s.flush();
  assert.equal(s.requests.length,1);
});
