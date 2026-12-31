import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { hookRuntime } from './helpers/commercial-ui.mjs';
import {businessDate} from '../src/lib/business-date.js';
import {payrollAccrualSuggestion,payrollReviewMonth} from '../src/lib/payroll-values.js';
import { canOpenFieldPath } from '../src/lib/permissions.js';
const require=createRequire(import.meta.url);let compiled;
async function renderer() {
  if(compiled)return compiled;
  const out=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Payroll from './src/components/payroll/PayrollWorkspace.jsx';export const render=()=>renderToStaticMarkup(React.createElement(Payroll));export const markup=element=>renderToStaticMarkup(element);export {setLanguage} from './src/lib/i18n.js';`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,format:'cjs',platform:'node',write:false,plugins:[{name:'payroll-ui',setup(b){
    b.onResolve({filter:/^react$/},a=>/(PayrollWorkspace|PayrollSourceMatches|PayrollSettlementPanel|PayrollAdvancePanel|MobilePayslipCard)\.jsx$/.test(a.importer)?{path:a.importer,namespace:'hooks'}:undefined);
    b.onLoad({filter:/.*/,namespace:'hooks'},a=>({contents:`import React from ${JSON.stringify(require.resolve('react'))};const key=${JSON.stringify(a.path)};export default {...React,createElement:(tag,props,...children)=>{globalThis.__payrollUI.capture(tag,props,children);return React.createElement(tag,props,...children);}};export const useState=v=>globalThis.__payrollUI.state(key,v),useRef=v=>globalThis.__payrollUI.ref(key,v),useEffect=(f,d)=>globalThis.__payrollUI.effect(key,f,d);export const useCallback=(fn,deps)=>{const slot=globalThis.__payrollUI.ref(key,null);if(!slot.current||deps.some((value,index)=>!Object.is(value,slot.current.deps[index])))slot.current={fn,deps};return slot.current.fn;};`,resolveDir:process.cwd()}));
    const mocks={
      '@/hooks/usePhoneLayout':'export const usePhoneLayout=()=>Boolean(globalThis.__payrollUI.phone);',
      '@/api/erpClient':'export const erp={accounting:{payroll:input=>globalThis.__payrollUI.save(input)}};',
      '@/lib/router':`export const useBack=()=>()=>{};export const useSearchParams=()=>[new URLSearchParams(globalThis.__payrollUI.search),update=>{const q=typeof update==='function'?update(new URLSearchParams(globalThis.__payrollUI.search)):update;globalThis.__payrollUI.selectedRun=q.get('run');globalThis.__payrollUI.search=q.toString();}];`,
      '@/components/shared/DataTable':'export default props=>{globalThis.__payrollUI.table=props;return null;};',
      '@/components/ui/button':`import React from 'react';export const Button=({children,...props})=>{globalThis.__payrollUI.capture('button',props,children);return React.createElement('button',props,children);};`,
      '@/components/ui/input':`import React from 'react';export const Input=props=>{globalThis.__payrollUI.inputs.push(props);return React.createElement('input',props);};`,
      '@/components/ui/dialog':`import React from 'react';export const Dialog=({children})=>React.createElement('div',null,children);export const DialogContent=Dialog,DialogDescription=Dialog,DialogHeader=Dialog,DialogTitle=Dialog;`,
    };
    b.onResolve({filter:/^@\//},a=>mocks[a.path]?{path:a.path,namespace:'leaf'}:undefined);b.onLoad({filter:/.*/,namespace:'leaf'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));
  }}]});const mod={exports:{}};new Function('require','module','exports',out.outputFiles[0].text)(require,mod,mod.exports);compiled=mod.exports.render;compiled.markup=mod.exports.markup;compiled.setLanguage=mod.exports.setLanguage;return compiled;
}
const current=businessDate();
const data=role=>({role,runs:[{id:'run',period_name:current.slice(0,7),status:role==='cashier'?'posted':'calculated'}],run:{id:'run',period_name:current.slice(0,7),status:role==='cashier'?'posted':'calculated',payroll_workflow_version:2,payroll_revision:1,total_gross:1000,total_net:1000,total_paid:0,total_outstanding:1000,payroll_posted_date:current.slice(0,8)+'01',payroll_approval_date:current},lines:[{id:'line',employee_id:'staff',employee_name:'Employee',base_salary:1000,gross_pay:1000,net_pay:1000,requested_base_salary:1000,amount_paid:0,outstanding_amount:1000}],treasury_accounts:[{id:'till',name:'Cash desk',balance:600}],accounts:[],payments:[],history:[]});
async function setup(role,{workspace=data(role),phone=false,search='',language='en'}={}) {
  const render=await renderer(),r=hookRuntime(),before=r.beforeRender.bind(r),capture=r.capture.bind(r),old={fetch:globalThis.fetch,window:globalThis.window,document:globalThis.document};
  r.workspace=workspace;r.phone=phone;r.search=search;r.elements=[];r.inputs=[];r.capture=(tag,props,children)=>{capture(tag,props,children);r.elements.push({tag,props:props || {},children});};r.beforeRender=()=>{before();r.elements=[];r.inputs=[];};globalThis.__payrollUI=r;
  globalThis.fetch=async()=>Response.json(r.workspace);globalThis.window={addEventListener(){},removeEventListener(){}};globalThis.document={documentElement:{},visibilityState:'visible',addEventListener(){},removeEventListener(){}};render.setLanguage(language);
  const paint=()=>{r.beforeRender();return render();};paint();await r.flush();paint();
  const close=()=>{render.setLanguage('en');r.cleanup();Object.assign(globalThis,old);delete globalThis.__payrollUI;};
  const field=(name,value)=>{const element=r.elements.find(e=>e.props.label===name);assert.ok(element,name);element.children[0].props.onChange({target:{value}});};
  const action=name=>{const cell=r.table.columns.find(c=>c.key==='_action').render(null,r.table.data[0]);const button=cell.props.children.find(c=>c && c.props.children===name);assert.ok(button,name);button.props.onClick();};
  return {r,paint,close,field,action,markup:render.markup};
}
test('GM can edit and save an individual requested payslip; failed saves retain the changed amount, evidence and optimistic revision',async()=>{
  const f=await setup('admin'),{r,paint}=f,requests=[];r.save=async body=>{requests.push(body);throw Error('Connection interrupted');};
  try{f.action('Review payslip');paint();r.inputs.find(p=>p['aria-label']==='Base pay for this period').onChange({target:{value:'1100'}});paint();f.field('Review / adjustment reason','Contract amount corrected');paint();f.field('Contract / attendance / payroll evidence reference','CONTRACT-001');paint();r.elements.find(e=>e.tag==='input' && e.props.type==='checkbox').props.onChange({target:{checked:true}});paint();await r.buttons.find(b=>b.label==='Save reviewed payslip').onClick();const html=paint();
    assert.match(html,/Connection interrupted/);assert.equal(r.inputs.find(p=>p['aria-label']==='Base pay for this period').value,'1100');assert.equal(requests[0].changes.adjustment_reference,'CONTRACT-001');assert.equal(requests[0].revision,1);assert.equal(requests[0].action,'reviewLine');
  }finally{f.close();}
});


test('reviewing an existing out-of-period employee displays the recorded start date in both languages',async()=>{
  const workspace=data('admin');workspace.lines[0].start_after_payroll_month='2024-03-15';
  for(const [language,message] of [['en',/This employee starts on/],['fr',/date d’entrée en fonction/]]){
    const f=await setup('admin',{workspace,language});
    try{
      const line=f.r.table.data[0];
      f.r.table.columns.find(column=>column.key==='employee_name').render(line.employee_name,line).props.onClick();
      const html=f.paint(),dateLabel=new Intl.DateTimeFormat(language+'-CM',{year:'numeric',month:'short',day:'numeric',timeZone:'Africa/Douala'}).format(new Date('2024-03-15T12:00:00Z'));
      assert.match(html,message);assert.ok(html.includes(dateLabel));
    }finally{f.close();}
  }
});

test('French payroll names the employee and amount fields for each historical allocation',async()=>{
  const workspace=data('admin'),date=current.slice(0,8)+'01';
  workspace.prior_salary_postings={amount:100,matchable:true,token:'verifie',sources:[
    {journal_id:'journal-id',journal_number:'JV-100',line_id:'l',date,amount:100},
  ]};
  const gm=await setup('admin',{workspace,language:'fr',phone:true});
  try{
    assert.match(gm.paint(),/Rapprocher les salaires déjà versés/);
    assert.ok(gm.r.elements.some(e=>e.tag==='select'&&e.props['aria-label']==='Salarié pour JV-100, affectation 1'));
    assert.ok(gm.r.inputs.some(input=>input['aria-label']==='Montant pour JV-100, affectation 1'));
  }finally{gm.close();}
  const cashier=await setup('cashier',{language:'fr',phone:true});
  try{
    const html=cashier.paint();
    assert.match(html,/Règlements par salarié/);assert.match(html,/aria-label="État du règlement"/);
    assert.doesNotMatch(html,/Employee salary payments|Employee settlement|Payment status/);
  }finally{cashier.close();}
});

test('GM can select the second worker and review only that payslip',async()=>{
  const workspace=data('admin');
  workspace.lines.push({...workspace.lines[0],id:'slip-b',employee_id:'b',employee_name:'Second worker',net_pay:300,base_salary:300});
  const f=await setup('admin',{workspace,phone:true}),{r,paint}=f,requests=[];
  r.save=async body=>{requests.push(body);return {};};
  try{
    assert.match(paint(),/Second worker · 300 XAF · Review required/);
    r.elements.find(e=>e.tag==='select'&&e.props['aria-label']==='Review payslip').props.onChange({target:{value:'slip-b'}});
    assert.match(paint(),/Payslip [—-] Second worker/);
    r.inputs.find(input=>input['aria-label']==='Base pay for this period').onChange({target:{value:'350'}});
    paint();f.field('Review / adjustment reason','Contract review');paint();f.field('Contract / attendance / payroll evidence reference','NOV-REVIEW');
    paint();r.elements.find(e=>e.tag==='input'&&e.props.type==='checkbox').props.onChange({target:{checked:true}});
    paint();await r.buttons.find(b=>b.label==='Save reviewed payslip').onClick();
    assert.equal(requests.length,1);assert.equal(requests[0].lineId,'slip-b');assert.equal(Number(requests[0].changes.base_salary),350);
    assert.equal(workspace.lines[0].base_salary,1000);
  }finally{f.close();}
});

test('Cashier receives full/partial payment controls without salary-edit or approval controls and retains the retry reference after failure',async()=>{
  const f=await setup('cashier'),{r,paint}=f,requests=[];r.save=async body=>{requests.push(body);throw Error('Insufficient funds');};
  try{assert.equal(r.buttons.some(b=>/Approve & record|New payroll run/.test(b.label)),false);f.action('Pay salary');paint();r.elements.find(e=>e.tag==='select' && e.props['aria-label']==='Salary treasury account').props.onChange({target:{value:'till'}});paint();r.buttons.find(b=>b.label==='Use available amount').onClick();paint();assert.equal(r.inputs.find(p=>p['aria-label']==='Salary payment amount').value,'600');f.field('Receipt / transfer reference','SALARY-001');paint();await r.buttons.find(b=>b.label==='Record salary payment').onClick();assert.match(paint(),/Insufficient funds/);assert.ok(r.elements.find(e=>e.tag==='fieldset'&&e.props.disabled));await r.buttons.find(b=>b.label==='Retry salary payment').onClick();paint();assert.equal(requests[0].amount,'600');assert.equal(requests[0].requestKey,requests[1].requestKey);assert.equal(requests[0].lineId,'line');assert.equal(requests[0].accountId,'till');
  }finally{f.close();}
});
test('cashier route permissions allow Payroll while operational and commercial staff cannot enter it',()=>{
  assert.equal(canOpenFieldPath('cashier','/payroll'),true);for(const role of ['commercial','driver','production_manager'])assert.equal(canOpenFieldPath(role,'/payroll'),false);
});

test('manager review moves to the previous earned month from December, including a year boundary',()=>{
  assert.equal(payrollReviewMonth('2026-11-30'),'2026-11');
  assert.equal(payrollReviewMonth('2026-12-01'),'2026-11');
  assert.equal(payrollReviewMonth('2027-01-31'),'2026-12');
  assert.equal(payrollReviewMonth('2028-03-01'),'2028-02');
});

test('GM can prepare the review month explicitly from mobile while the selected run stays separate',async()=>{
  const workspace=data('admin'),reviewMonth=payrollReviewMonth(current);
  workspace.run.period_name=workspace.runs[0].period_name='2020-11';
  const f=await setup('admin',{workspace,phone:true}),{r,paint}=f,requests=[];
  r.save=async body=>{requests.push(body);return {id:'new-period'};};
  try{
    assert.ok(!r.table.columns.some(c=>['amount_paid','outstanding_amount'].includes(c.key)));
    assert.match(f.markup(r.table.mobileRow(workspace.lines[0])),/Estimated net pay/);
    r.buttons.find(b=>b.label.startsWith('Prepare ')&&b.label.endsWith(' payroll')).onClick();
    paint();
    assert.equal(r.inputs.find(i=>i.type==='month').value,reviewMonth);
    await r.buttons.find(b=>b.label==='Prepare salary requests').onClick();
    assert.equal(requests.length,1);
    assert.equal(requests[0].action,'create');
    assert.equal(requests[0].month,Number(reviewMonth.slice(5,7)));
    assert.equal(requests[0].year,Number(reviewMonth.slice(0,4)));
    assert.equal(r.selectedRun,'new-period');
  }finally{f.close();}
});

test('a missing review month leaves older runs selectable and opens no draft until requested',async()=>{
  const workspace=data('admin');
  workspace.runs[0].period_name='2020-02';workspace.run=null;workspace.lines=[];
  const f=await setup('admin',{workspace}),{r,paint}=f;
  try{
    const html=paint();
    assert.match(html,/Review salaries earned in /);
    const period=r.elements.find(e=>e.tag==='select'&&e.props['aria-label']==='Payroll period');
    assert.equal(period.props.value,'');
    assert.equal(period.children.flat(Infinity).filter(Boolean)[0].props.value,'');
    assert.ok(r.buttons.some(b=>b.label.startsWith('Prepare ')&&b.label.endsWith(' payroll')));
    assert.ok(!r.buttons.some(b=>b.label==='Prepare salary requests'||b.label==='Approve & record payables'));
    assert.equal(r.selectedRun,undefined);
    period.props.onChange({target:{value:'run'}});
    assert.equal(r.selectedRun,'run');
  }finally{f.close();}
});

test('a December payroll link prepares only December or opens an existing earned month',async()=>{
  const workspace=data('admin');
  workspace.run.period_name='November payroll';workspace.run.year=2026;workspace.run.month=11;
  workspace.runs=[workspace.run];
  const f=await setup('admin',{workspace,search:'month=2026-12'}),{r,paint}=f;
  const requests=[];r.save=async body=>{requests.push(body);return {id:'dec'};};
  try{
    await r.flush();let html=paint();assert.match(html,/Choose the month the salaries were earned/);
    const month=r.inputs.find(i=>i.type==='month');
    assert.equal(month.value,'2026-12');
    assert.equal(requests.length,0);
    month.onChange({target:{value:'2026-11'}});paint();
    assert.ok(!r.buttons.some(b=>b.label==='Prepare salary requests'));
    r.buttons.find(b=>b.label==='Open Payroll').onClick();
    assert.equal(r.selectedRun,workspace.run.id);
    assert.equal(requests.length,0);
  }finally{f.close();}
  const existing=await setup('admin',{workspace,search:'month=2026-11'});
  try{await existing.r.flush();existing.paint();assert.equal(existing.r.selectedRun,workspace.run.id);}finally{existing.close();}
  const cashier=await setup('cashier',{workspace:{...workspace,role:'cashier'},search:'month=2026-12'});
  try{await cashier.r.flush();assert.match(cashier.paint(),/No approved payroll for December 2026/);assert.ok(!cashier.r.buttons.some(b=>b.label==='Prepare salary requests'));}finally{cashier.close();}
});



test('GM reviews a payslip and splits an earlier 95,000 FCFA salary payment between two employees before approval',async()=>{
  const workspace=data('admin'),date=current.slice(0,8)+'01';
  workspace.lines[0]={...workspace.lines[0],base_salary:125000,net_pay:125000,payroll_reviewed_by:'gm'};
  workspace.lines.push({...workspace.lines[0],id:'second-slip',employee_id:'second',employee_name:'Second employee',base_salary:75000,net_pay:75000});
  workspace.run.total_net=200000;
  workspace.prior_salary_postings={amount:95000,journal_count:1,matchable:true,token:'review-signature',sources:[
    {journal_id:'cash-journal',journal_number:'JV-NOV',line_id:'wages-debit',date,amount:95000,description:'Salary paid from petty cash'},
  ]};
  const f=await setup('admin',{workspace}),{r,paint}=f,requests=[];
  const button=label=>r.buttons.find(b=>b.label===label);
  const assign=(n,id)=>r.elements.find(e=>e.tag==='select'&&e.props['aria-label']==='Employee for JV-NOV, allocation '+n).props.onChange({target:{value:id}});
  const amount=(n,value)=>r.inputs.find(input=>input['aria-label']==='Amount for JV-NOV, allocation '+n).onChange({target:{value}});
  r.save=async input=>{requests.push(input);return {};};
  try{
    assert.match(paint(),/Salary paid from petty cash/);assert.equal(button('Approve & record payables').disabled,true);
    r.elements.find(e=>e.tag==='select'&&e.props['aria-label']==='Review payslip').props.onChange({target:{value:'second-slip'}});
    paint();assert.equal(r.inputs.find(input=>input['aria-label']==='Base pay for this period').value,'75000');
    assert.equal(button('Save reviewed payslip').disabled,false);
    await button('Save reviewed payslip').onClick();paint();
    assert.equal(requests[0].action,'reviewLine');assert.equal(requests[0].lineId,'second-slip');
    assign(1,'second');assert.match(paint(),/Matched payments exceed net pay for Second employee/);
    amount(1,'50000');paint();button('Split payment').onClick();paint();
    assign(2,'staff');paint();assert.equal(button('Approve & record payables').disabled,false);
    button('Approve & record payables').onClick();let html=paint();assert.match(html,/Earlier salary payments/);assert.match(html,/105,000 XAF/);
    await r.buttons.filter(b=>b.label==='Approve & record payables').at(-1).onClick();
    assert.equal(requests.length,2);assert.equal(requests[1].priorSalaryToken,'review-signature');
    assert.deepEqual(requests[1].priorSalaryMatches,[{sourceLineId:'wages-debit',employeeId:'second',amount:50000},{sourceLineId:'wages-debit',employeeId:'staff',amount:45000}]);
  }finally{f.close();}
});

test('cashier filters names by settlement and sees earlier journals only for the selected employee',async()=>{
  const workspace=data('cashier'),base=workspace.lines[0];
  workspace.lines.push({...base,id:'part',employee_id:'second',employee_name:'Second employee',amount_paid:250,outstanding_amount:750,prior_salary_payments:[{journal_id:'j2',journal_number:'JV-PAID-2',source_line_id:'line2',date:current,amount:250}]},
    {...base,id:'full',employee_id:'third',employee_name:'Paid employee',amount_paid:1000,outstanding_amount:0});
  const f=await setup('cashier',{workspace,phone:true}),{r,paint}=f;
  const filter=label=>r.buttons.find(b=>b['aria-pressed']!==undefined&&b.label.startsWith(label)).onClick();
  try{
    filter('Partly paid');paint();assert.deepEqual(r.table.data.map(row=>row.id),['part']);
    r.elements.find(e=>e.tag==='select'&&e.props['aria-label']==='Employee settlement').props.onChange({target:{value:'part'}});
    const html=paint();assert.match(html,/Earlier salary payment/);assert.match(html,/href="\/accounting\/journals\/j2"/);
    filter('Paid');assert.doesNotMatch(paint(),/JV-PAID-2/);assert.deepEqual(r.table.data.map(row=>row.id),['full']);
    r.elements.find(e=>e.tag==='select'&&e.props['aria-label']==='Employee settlement').props.onChange({target:{value:'full'}});
    paint();assert.equal(r.buttons.find(b=>b.label==='Pay selected').disabled,true);
    filter('Unpaid');paint();assert.deepEqual(r.table.data.map(row=>row.id),['line']);
  }finally{f.close();}
});

test('Cashier selects one employee, enters an actual partial amount and sees salary and treasury remainders',async()=>{
 const workspace=data('cashier');workspace.run.total_net=1600;workspace.run.total_gross=1600;workspace.run.total_paid=200;workspace.run.total_outstanding=1400;workspace.lines[0]={...workspace.lines[0],amount_paid:200,outstanding_amount:800};workspace.lines.push({...workspace.lines[0],id:'second-line',employee_id:'second',employee_name:'Second employee',net_pay:600,base_salary:600,gross_pay:600,amount_paid:0,outstanding_amount:600});workspace.payments=[{id:'paid-first',payroll_line_id:'line',party_name:'Employee',payment_date:current,amount:200,payment_number:'SAL-FIRST',reference:'FIRST-INSTALLMENT',treasury_account_name:'Cash desk'}];
 const f=await setup('cashier',{workspace,phone:true}),{r,paint}=f,requests=[];r.save=async body=>{requests.push(body);workspace.lines[0]={...workspace.lines[0],amount_paid:500,outstanding_amount:500};workspace.run.total_paid=500;workspace.run.total_outstanding=1100;workspace.treasury_accounts[0].balance=300;return {outstanding_amount:500};};
 try{
  let html=paint();assert.match(html,/Earned salary expense/);assert.match(html,/Cash paid/);assert.match(html,/Still payable/);assert.equal(r.buttons.find(b=>b.label==='Pay selected').disabled,true);
  r.elements.find(e=>e.tag==='select'&&e.props['aria-label']==='Employee settlement').props.onChange({target:{value:'line'}});html=paint();assert.match(html,/FIRST-INSTALLMENT/);assert.equal(r.buttons.find(b=>b.label==='Pay selected').disabled,false);r.buttons.find(b=>b.label==='Pay selected').onClick();paint();assert.equal(r.inputs.find(input=>input['aria-label']==='Salary payment amount').value,'');assert.equal(r.buttons.find(b=>b.label==='Record salary payment').disabled,true);
  r.elements.find(e=>e.tag==='select'&&e.props['aria-label']==='Salary treasury account').props.onChange({target:{value:'till'}});paint();r.inputs.find(input=>input['aria-label']==='Salary payment amount').onChange({target:{value:'300'}});f.field('Receipt / transfer reference','SECOND-INSTALLMENT');html=paint();assert.match(html,/Salary remaining after this payment/);assert.match(html,/500 XAF/);assert.match(html,/Treasury balance after this payment/);assert.match(html,/300 XAF/);assert.equal(r.buttons.find(b=>b.label==='Record salary payment').disabled,false);
  await r.buttons.find(b=>b.label==='Record salary payment').onClick();html=paint();assert.equal(requests.length,1);assert.equal(requests[0].action,'pay');assert.equal(requests[0].lineId,'line');assert.equal(requests[0].amount,'300');assert.equal(requests[0].date,current);assert.equal(requests[0].accountId,'till');assert.equal(workspace.lines[1].outstanding_amount,600);assert.match(html,/1,100 XAF/);
  const card=f.markup(r.table.mobileRow(workspace.lines[0]));assert.match(card,/Already paid/);assert.match(card,/Still payable/);assert.match(card,/Partly paid/);
 }finally{f.close();}
});

test('blank, zero, overdrawn, excessive, invalid-date and missing-reference installments never submit',async()=>{
 const f=await setup('cashier'),{r,paint}=f,requests=[];r.save=async body=>{requests.push(body);return {};};
 try{
  f.action('Pay salary');paint();r.elements.find(e=>e.tag==='select'&&e.props['aria-label']==='Salary treasury account').props.onChange({target:{value:'till'}});f.field('Receipt / transfer reference','ACTUAL-PAYMENT');paint();
  for(const amount of ['', '0','-1','600.001','601','1001']){r.inputs.find(input=>input['aria-label']==='Salary payment amount').onChange({target:{value:amount}});paint();const button=r.buttons.find(b=>b.label==='Record salary payment');assert.equal(button.disabled,true,amount);await button.onClick();}
  assert.equal(requests.length,0);r.inputs.find(input=>input['aria-label']==='Salary payment amount').onChange({target:{value:'300'}});paint();r.inputs.find(input=>input['aria-label']==='Salary payment date').onChange({target:{value:'2000-01-01'}});paint();assert.equal(r.buttons.find(b=>b.label==='Record salary payment').disabled,true);await r.buttons.find(b=>b.label==='Record salary payment').onClick();assert.equal(requests.length,0);
  r.inputs.find(input=>input['aria-label']==='Salary payment date').onChange({target:{value:current}});f.field('Receipt / transfer reference','');paint();assert.equal(r.buttons.find(b=>b.label==='Record salary payment').disabled,true);
 }finally{f.close();}
});

test('an unknown payment response locks its payload, exposes resolution and retries exactly once',async()=>{
 const f=await setup('cashier'),{r,paint}=f,requests=[];let fail=true,finish;r.save=async body=>{requests.push(structuredClone(body));if(fail)throw Error('Response interrupted');return new Promise(resolve=>{finish=()=>resolve({reused:true});});};
 try{
  f.action('Pay salary');paint();r.elements.find(e=>e.tag==='select'&&e.props['aria-label']==='Salary treasury account').props.onChange({target:{value:'till'}});r.inputs.find(input=>input['aria-label']==='Salary payment amount').onChange({target:{value:'300'}});f.field('Receipt / transfer reference','STABLE-INSTALLMENT');paint();await r.buttons.find(b=>b.label==='Record salary payment').onClick();paint();assert.match(paint(),/still needs confirmation/);assert.ok(r.elements.find(e=>e.tag==='fieldset'&&e.props.disabled));
  r.inputs.find(input=>input['aria-label']==='Salary payment amount').onChange({target:{value:'400'}});paint();assert.equal(r.inputs.find(input=>input['aria-label']==='Salary payment amount').value,'300');r.buttons.find(b=>b.label==='Resolve salary payment').onClick();paint();fail=false;const retry=r.buttons.find(b=>b.label==='Retry salary payment'),waiting=retry.onClick();await retry.onClick();paint();assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);finish();await waiting;assert.doesNotMatch(paint(),/still needs confirmation/);
 }finally{f.close();}
});

test('GM approval reviews earned-month accrual explicitly while keeping cash payments separate',async()=>{
 const earlier=new Date(current+'T12:00:00Z');earlier.setUTCDate(1);earlier.setUTCMonth(earlier.getUTCMonth()-1);const month=earlier.toISOString().slice(0,7),workspace=data('admin');workspace.run.period_name=month;workspace.runs[0].period_name=month;workspace.lines[0].payroll_reviewed_by='gm';
 const f=await setup('admin',{workspace}),{r,paint}=f,requests=[];r.save=async body=>{requests.push(body);return {};};
 try{
  r.buttons.find(b=>b.label==='Approve & record payables').onClick();let html=paint();const field=r.inputs.find(input=>input['aria-label']==='Payroll expense accrual date');assert.equal(field.value,payrollAccrualSuggestion(month,current));assert.equal(field.min,month+'-01');assert.match(html,/Accrued Expenses.*Accrued Salaries/);
  field.onChange({target:{value:current}});paint();assert.equal(r.buttons.filter(b=>b.label==='Approve & record payables').at(-1).disabled,true);
  r.inputs.find(input=>input['aria-label']==='Payroll expense accrual date').onChange({target:{value:month+'-15'}});paint();await r.buttons.filter(b=>b.label==='Approve & record payables').at(-1).onClick();assert.equal(requests[0].action,'approve');assert.equal(requests[0].accrualDate,month+'-15');assert.equal(requests.some(body=>body.action==='pay'),false);
 }finally{f.close();}
});

test('GM authorizes a documented employee overdraft and Cashier disburses the same authorization once',async()=>{
  const grant={id:'authorized',party_id:'staff',party_name:'Employee',payroll_advance_kind:'employee_overdraft',amount:500,status:'approved'};
  const state=role=>({...data(role),advance_employees:[{id:'staff',name:'Employee',outstanding_advance:0}],advances:role==='admin'?[]:[grant]});
  const gm=await setup('admin',{workspace:state('admin'),phone:true});
  const authorized=[];
  try {
    gm.r.save=async body=>{authorized.push(body);return {id:grant.id};};
    gm.r.buttons.find(b=>b.label==='Authorize employee advance').onClick();gm.paint();
    gm.field('Employee','staff');gm.paint();gm.field('Advance type','employee_overdraft');gm.paint();
    gm.field('Amount','500');gm.paint();gm.field('Authorization reference','Signed request');gm.paint();
    await gm.r.elements.find(e=>e.tag==='form').props.onSubmit({preventDefault(){}});
    assert.equal(authorized.length,1);
    assert.deepEqual(authorized[0],{action:'authorizeAdvance',employeeId:'staff',kind:'employee_overdraft',amount:500,reference:'Signed request',requestKey:authorized[0].requestKey});
    assert.ok(authorized[0].requestKey);
  }finally{gm.close();}
  const cashier=await setup('cashier',{workspace:state('cashier'),phone:true});
  const paid=[];
  try {
    cashier.r.save=async body=>{paid.push(body);if(paid.length===1)throw Error('Connection lost');return {};};
    assert.ok(!cashier.r.buttons.some(b=>b.label==='Authorize employee advance'));
    cashier.r.buttons.find(b=>b.label==='Pay employee advance').onClick();cashier.paint();
    cashier.field('Pay from','till');cashier.paint();cashier.field('Receipt / transfer reference','Transfer 33');cashier.paint();
    const submit=()=>cashier.r.elements.find(e=>e.tag==='form').props.onSubmit({preventDefault(){}});
    await submit();cashier.paint();assert.ok(cashier.r.buttons.some(b=>b.label==='Retry same request'));
    await submit();cashier.paint();
    assert.deepEqual(paid[0],paid[1]);assert.deepEqual(paid[0],{action:'disburseAdvance',advanceId:grant.id,accountId:'till',date:current,reference:'Transfer 33',requestKey:paid[0].requestKey});
  }finally{cashier.close();}
});

test('payslip recovery cannot exceed the employee balance and reduces net pay',async()=>{
  const workspace=data('admin');
  workspace.lines[0].available_advance=400;
  const f=await setup('admin',{workspace}),saved=[];
  f.r.save=async body=>{saved.push(body);return {};};
  try {
    f.action('Review payslip');f.paint();
    f.field('Advance recovery on this payslip','401');f.paint();
    assert.equal(f.r.buttons.find(b=>b.label==='Save reviewed payslip').disabled,true);
    f.field('Advance recovery on this payslip','300');
    const html=f.paint();assert.match(html,/700 XAF/);
    await f.r.buttons.find(b=>b.label==='Save reviewed payslip').onClick();
    assert.equal(saved[0].changes.employee_advance_recovery,'300');
    assert.equal(saved[0].changes.other_deductions,'0');
  }finally{f.close();}
});

test('a GM can inspect prior wage journals and approval is blocked until reconciled',async()=>{
  const workspace=data('admin');workspace.lines[0].payroll_reviewed_by='gm';
  workspace.prior_salary_postings={amount:360000,journal_count:8,account_count:2,journal_numbers:['JV-010','JV-011'],journals:[{id:'j10',number:'JV-010'},{id:'j11',number:'JV-011'}]};
  const f=await setup('admin',{workspace,phone:true});
  try {
    const marker='Salary expense already posted for '+workspace.run.period_name;
    let html=f.paint();assert.ok(html.includes(marker));assert.match(html,/360,000 XAF/);assert.match(html,/Journal entries: 8/);
    const approve=f.r.buttons.find(b=>b.label==='Approve & record payables');
    assert.equal(approve.disabled,true);
    approve.onClick();html=f.paint();
    assert.ok(html.includes(marker));assert.match(html,/href="\/accounting\/journals\/j10"[^>]*>JV-010/);
    assert.ok(!f.r.inputs.some(input=>input['aria-label']==='Payroll expense accrual date'));
  }finally{f.close();}
  const cashier=await setup('cashier',{workspace:{...data('cashier'),prior_salary_postings:workspace.prior_salary_postings}});
  try{assert.doesNotMatch(cashier.paint(),/Salary expense already posted/);}finally{cashier.close();}
});


test('GM can inspect the same signed sale and credit evidence on open and posted payslips',async()=>{
  for(const status of ['calculated','posted']){
    const workspace=data('admin');workspace.run.status=status;
    workspace.lines[0].sales_earnings={basis:'acquired_revenue',commission:0,eligible_sales:0,commission_rate_percent:5,sources:[
      {source_key:'sale',type:'invoice',reference:'INV-400000',date:current,journal_reference:'SALE-JRN',journal_id:'sale-journal',eligible_amount:400000,document_amount:477000},
      {source_key:'credit',type:'sale_credit',reference:'INV-400000',date:current,original_date:current,journal_reference:'CREDIT-JRN',journal_id:'credit-journal',original_journal_id:'sale-journal',eligible_amount:-400000,document_amount:-477000},
    ]};
    const f=await setup('admin',{workspace});
    try{f.action(status==='posted'?'View payslip':'Review payslip');const html=f.paint();
      assert.match(html,/Bonus calculation details/);assert.match(html,/INV-400000/);assert.match(html,/SALE-JRN/);assert.match(html,/CREDIT-JRN/);assert.match(html,/Original journal/);
    }finally{f.close();}
  }
});
