import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { hookRuntime } from './helpers/commercial-ui.mjs';
import { ROLE_DEFINITIONS } from '../src/lib/permissions.js';
import { catalogueFromStored } from '../src/server/domain/role-catalogue.js';
import { roleDefinitions } from '../src/lib/staff-role-assignments.js';
const require=createRequire(import.meta.url),catalogue=catalogueFromStored({roles:{productionassistants:{key:'productionassistants',label:'Production Assistants',category:'Operations',duties:['Monitor fermentation'],template_role:'employee',modules:['inventory']}}}),definitions=roleDefinitions(catalogue,ROLE_DEFINITIONS);
const worker={id:'worker',full_name:'Factory Worker',role:'productionassistants',base_salary:125000,status:'active',contract_type:'temporary',responsibilities:'Monitor fermentation'};
let compiled;
async function renderer(){if(compiled)return compiled;const mocks={
  '@/api/erpClient':`export const erp=new Proxy({},{get:(_,key)=>globalThis.__roleUI.client[key]});export const invalidateERPReads=()=>{globalThis.__roleUI.invalidations++;};`,
  '@/hooks/useCurrentUser':`export const useCurrentUser=()=>globalThis.__roleUI.session;`,
  '@/lib/auth-provider':`export const usesClerk=()=>false;`,
  '@/lib/staff-invitations-client':`export const inviteEmployee=async()=>({status:'existing_account'});`,
  '@/components/ui/use-toast':`export const useToast=()=>({toast:message=>globalThis.__roleUI.notifications.push(message)});`,
  '@/components/employees/RoleInfo':`export default ()=>null;`,
  '@/components/ui/button':`import React from 'react';export const Button=({children,...props})=>{globalThis.__roleUI.capture('button',props,children);return React.createElement('button',props,children);};`,
  '@/components/ui/input':`import React from 'react';export const Input=props=>{globalThis.__roleUI.capture('input',props,[]);return React.createElement('input',props);};`,
  '@/components/ui/textarea':`import React from 'react';export const Textarea=props=>React.createElement('textarea',props);`,
  '@/components/ui/sheet':`import React from 'react';export const Sheet=({open,children})=>open?React.createElement('div',{role:'dialog'},children):null;export const SheetContent=({children})=>React.createElement('section',null,children);export const SheetHeader=SheetContent,SheetTitle=SheetContent,SheetDescription=SheetContent;`,
  '@/components/ui/dialog':`import React from 'react';export const Dialog=({open,children})=>open?React.createElement('div',null,children):null;export const DialogContent=({children})=>React.createElement('section',null,children);export const DialogHeader=DialogContent,DialogTitle=DialogContent,DialogDescription=DialogContent;`,
  '@/components/ui/select':`import React from 'react';export const Select=props=>{globalThis.__roleUI.selects.push(props);return React.createElement('div',null,props.children);};export const SelectContent=Select,SelectItem=({children})=>React.createElement('div',null,children),SelectTrigger=SelectItem,SelectValue=()=>null;`,
};const hooks={name:'hooks',setup(b){b.onResolve({filter:/^react$/},args=>/(Employees|EmployeeRoleDirectory|EmployeeRoleDrawer|RoleOrganigram|RoleAccessReference|RoleEditorSheet|StaffRoleSwitcher|EmployeeFormDialog)\.jsx$/.test(args.importer)?{path:args.importer,namespace:'hooks'}:undefined);b.onLoad({filter:/.*/,namespace:'hooks'},({path:key})=>({contents:`import React from ${JSON.stringify(require.resolve('react'))};export default {...React,createElement:(tag,props,...children)=>{globalThis.__roleUI.capture(tag,props,children);return React.createElement(tag,props,...children);}};export const useState=v=>globalThis.__roleUI.state(${JSON.stringify(key)},v),useRef=v=>globalThis.__roleUI.ref(${JSON.stringify(key)},v),useEffect=(fn,deps)=>globalThis.__roleUI.effect(${JSON.stringify(key)},fn,deps),useMemo=fn=>fn(),useCallback=fn=>fn;`,resolveDir:process.cwd()}));b.onResolve({filter:/^@\//},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'mock'}:undefined);b.onResolve({filter:/^\.\/RoleInfo$/},()=>({path:'@/components/employees/RoleInfo',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));}};
const out=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Directory from './src/components/employees/EmployeeRoleDirectory.jsx';import Drawer from './src/components/employees/EmployeeRoleDrawer.jsx';import Chart from './src/components/employees/RoleOrganigram.jsx';import Switcher from './src/components/employees/StaffRoleSwitcher.jsx';import Employees from './src/views/Employees.jsx';import Form from './src/components/employees/EmployeeFormDialog.jsx';export const render=(kind,props)=>renderToStaticMarkup(React.createElement({directory:Directory,drawer:Drawer,chart:Chart,switcher:Switcher,employees:Employees,form:Form}[kind],props));`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,platform:'node',format:'cjs',jsx:'transform',write:false,plugins:[hooks],logLevel:'error'});const mod={exports:{}};new Function('require','module','exports',out.outputFiles[0].text)(require,mod,mod.exports);return compiled=mod.exports.render;}
function runtime(){const r=hookRuntime(),before=r.beforeRender.bind(r),label=v=>Array.isArray(v)?v.map(label).join(''):typeof v==='string'?v:label(v?.props?.children||[]);r.fields=[];r.selects=[];r.invalidations=0;r.capture=(tag,props,children)=>{if(tag==='form')r.submitForm=()=>props.onSubmit({preventDefault(){}});if(tag==='button')r.buttons.push({...props,label:label(children)});if(['input','select','textarea'].includes(tag))r.fields.push({...props,tag});};r.beforeRender=()=>{before();r.fields=[];r.selects=[];};r.session={role:'admin'};r.client={entities:{Employee:{filter:async()=>[worker]},User:{list:async()=>[]}}};return r;}
async function setup(){const r=runtime(),render=await renderer();globalThis.__roleUI=r;globalThis.window={dispatchEvent(){},addEventListener(){},removeEventListener(){},location:{assign:path=>r.navigation.push(path)}};globalThis.document={visibilityState:'visible'};return {r,draw:(kind,props)=>{r.beforeRender();return render(kind,props);},close:()=>{r.cleanup();delete globalThis.__roleUI;delete globalThis.window;delete globalThis.document;}};}
const button=(r,label)=>{const value=r.buttons.find(b=>b.label===label);assert.ok(value,'Missing button '+label);return value;};
test('role directory contains only roles and counts, places Hotesse last and opens locally',async()=>{const {r,draw,close}=await setup(),opened=[];try{const html=draw('directory',{definitions,employees:[worker],onOpen:key=>opened.push(key)});assert.doesNotMatch(html,/Factory Worker|125.?000/);assert.ok(html.indexOf('data-role="employee"')<html.indexOf('data-role="hotesse"'));r.buttons.find(b=>b['data-role']==='productionassistants').onClick();assert.deepEqual(opened,['productionassistants']);assert.deepEqual(r.navigation,[]);}finally{close();}});
test('several workers require a chooser then show salary and duties inside the same slide',async()=>{const {r,draw,close}=await setup(),props={open:true,onOpenChange(){},role:catalogue.roles.productionassistants,definitions,catalogue,employees:[worker,{...worker,id:'second',full_name:'Second Worker',base_salary:140000}],canManage:true};try{assert.match(draw('drawer',props),/Choose a worker/);button(r,'Second Worker').onClick();const html=draw('drawer',props);assert.match(html,/140[\s,.]?000/);assert.match(html,/Monitor fermentation/);assert.match(html,/role="dialog"/);assert.deepEqual(r.navigation,[]);button(r,'Back to workers').onClick();assert.match(draw('drawer',props),/Choose a worker/);}finally{close();}});
test('one worker opens directly with contract extension and shared-duty controls; staff viewers get no mutation controls',async()=>{const {draw,close}=await setup(),props={open:true,onOpenChange(){},role:catalogue.roles.productionassistants,definitions,catalogue,employees:[worker]};try{let html=draw('drawer',{...props,canManage:true});assert.match(html,/Factory Worker|125[\s,.]?000/);assert.match(html,/Extend term contract/);assert.match(html,/Shared duties/);html=draw('drawer',props);assert.doesNotMatch(html,/Save duties|Save extension|Delete role/);}finally{close();}});
test('organigram tiles are text only and open details without icons or leadership/subtext',async()=>{const {r,draw,close}=await setup(),opened=[];try{const html=draw('chart',{definitions,onOpen:key=>opened.push(key)});assert.doesNotMatch(html,/<svg|Company leadership|Coordinated by|Finance supports|Shared operations/);assert.equal((html.match(/data-role=/g)||[]).length,definitions.length);r.buttons.find(b=>b['data-role']==='cashier').onClick();assert.deepEqual(opened,['cashier']);}finally{close();}});
test('role deletion requires a reason and submits only the selected unused role to the checked route',async()=>{const {r,draw,close}=await setup(),oldFetch=globalThis.fetch,calls=[],props={open:true,onOpenChange(){},role:catalogue.roles.driver,definitions,catalogue,employees:[worker],canManage:true};globalThis.fetch=async(url,options)=>{calls.push([url,JSON.parse(options.body)]);return Response.json({catalogue});};try{draw('drawer',props);button(r,'Delete role').onClick();draw('drawer',props);assert.equal(button(r,'Confirm role deletion').disabled,true);r.fields.find(f=>f['aria-label']==='Role deletion reason').onChange({target:{value:'Consolidate'}});draw('drawer',props);await button(r,'Confirm role deletion').onClick();assert.equal(calls[0][0],'/api/staff/roles');assert.equal(calls[0][1].action,'deleteRole');assert.equal(calls[0][1].roleKey,'driver');}finally{globalThis.fetch=oldFetch;close();}});
test('duty editor sends the same employee with selected dates and notes; contract extension retains that identity',async()=>{const {r,draw,close}=await setup(),oldFetch=globalThis.fetch,calls=[],props={open:true,onOpenChange(){},role:catalogue.roles.productionassistants,definitions,catalogue,employees:[worker],canManage:true};globalThis.fetch=async(url,options)=>{calls.push(JSON.parse(options.body));return Response.json({employee:{...worker,staff_roles_revision:1}});};try{draw('drawer',props);r.fields.find(f=>f['aria-label']==='Assign Cashier').onChange({target:{checked:true}});draw('drawer',props);r.fields.find(f=>f['aria-label']==='Duty notes for Cashier').onChange({target:{value:'Afternoon shift'}});draw('drawer',props);await button(r,'Save duties').onClick();assert.equal(calls[0].employeeId,'worker');assert.equal(calls[0].assignments[0].role_key,'cashier');assert.equal(calls[0].assignments[0].notes,'Afternoon shift');draw('drawer',props);r.fields.find(f=>f['aria-label']==='New contract end').onChange({target:{value:'2027-12-31'}});r.fields.find(f=>f['aria-label']==='Renewal reason').onChange({target:{value:'Extend term'}});draw('drawer',props);await button(r,'Save extension').onClick();assert.equal(calls[1].action,'renewContract');assert.equal(calls[1].employeeId,'worker');}finally{globalThis.fetch=oldFetch;close();}});
test('own role switch sends no other employee and reloads after server acceptance',async()=>{const {r,draw,close}=await setup(),oldFetch=globalThis.fetch,calls=[];r.session={role:'employee',employee:worker};globalThis.fetch=async(url,options)=>{if(options?.method==='POST'){calls.push(JSON.parse(options.body));return Response.json({});}return Response.json({roles:[{key:'productionassistants',label:'Production Assistants'},{key:'cashier',label:'Cashier'}],active_role:'productionassistants',revision:3});};try{draw('switcher');await r.flush();draw('switcher');r.fields.find(f=>f['aria-label']==='My work role').onChange({target:{value:'cashier'}});draw('switcher');await button(r,'Switch').onClick();assert.deepEqual(calls,[{action:'activate',roleKey:'cashier',revision:3}]);assert.deepEqual(r.navigation,['/']);}finally{globalThis.fetch=oldFetch;close();}});
test('Employees loads people once and clicking a role opens its worker within the landing page',async()=>{const {r,draw,close}=await setup(),oldFetch=globalThis.fetch;let reads=0;r.client.entities.Employee.filter=async()=>{reads++;return[worker];};globalThis.fetch=async()=>Response.json(catalogue);try{draw('employees',{embedded:true});await r.flush();let html=draw('employees',{embedded:true});assert.doesNotMatch(html,/Factory Worker/);r.buttons.find(b=>b['data-role']==='productionassistants').onClick();html=draw('employees',{embedded:true});assert.match(html,/Factory Worker/);assert.match(html,/role="dialog"/);assert.equal(reads,1);assert.deepEqual(r.navigation,[]);}finally{globalThis.fetch=oldFetch;close();}});
test('new Hotesse defaults to temporary while existing employee contracts are retained',async()=>{for(const employee of [null,{...worker,role:'employee',contract_type:'permanent'}]){const {r,draw,close}=await setup(),props={open:true,onOpenChange(){},employee,employees:[],roleDefinitions:definitions,onSaved(){}};try{draw('form',props);await r.flush();draw('form',props);r.selects.find(s=>s.value===(employee?'employee':'')).onValueChange('hotesse');draw('form',props);assert.ok(r.selects.some(s=>s.value===(employee?'permanent':'temporary')));}finally{close();}}});

test('employee edits preserve the checked login link and require saving drafts before changing sign-in',async()=>{
  const {r,draw,close}=await setup(),employee={...worker,job_title:'Factory worker',user_id:'old-login',user_email:'old@example.test',email:'contact@example.test'},updates=[];
  const props={open:true,onOpenChange(){},employee,employees:[employee],roleDefinitions:definitions,onSaved(){}};
  let userReads=0;r.client.entities.User.list=async()=>{userReads++;return[];};
  r.client.entities.Employee.update=async(id,payload)=>{updates.push({id,payload});return{...employee,...payload};};
  try{
    draw('form',props);await r.flush();draw('form',props);
    assert.equal(button(r,'Change sign-in').disabled,false);assert.equal(userReads,0);
    r.fields.find(field=>field.type==='email').onChange({target:{value:'new-contact@example.test'}});
    assert.match(draw('form',props),/Save profile changes before changing sign-in/);
    assert.equal(button(r,'Change sign-in').disabled,true);
    const save=r.buttons.find(row=>row.label.trim()==='Save changes');assert.equal(save.type,'submit');await r.submitForm();
    assert.equal(updates.length,1);assert.equal(updates[0].id,employee.id);
    assert.equal(updates[0].payload.email,'new-contact@example.test');
    assert.equal(Object.hasOwn(updates[0].payload,'user_id'),false);
    assert.equal(Object.hasOwn(updates[0].payload,'user_email'),false);
  }finally{close();}
});

test('employee commission settings are editable for supply-chain and custom roles without changing their role or inventing rates',async()=>{
  for(const role of ['supply_chain_manager','productionassistants']){
    const {r,draw,close}=await setup(),employee={...worker,role,job_title:'Operations',commission_rate_percent:null,new_customer_bonus:null},updates=[];
    const props={open:true,onOpenChange(){},employee,employees:[employee],roleDefinitions:definitions,onSaved(){}};
    r.client.entities.Employee.update=async(id,payload)=>{updates.push({id,payload});return{...employee,...payload};};
    try{
      draw('form',props);await r.flush();const html=draw('form',props);
      assert.match(html,/Commission on net sales to acquired customers/);assert.match(html,/Bonus per verified new customer/);assert.doesNotMatch(html,/Monthly verified new customers|Monthly approved supplies/);
      const rate=r.fields.find(field=>field.type==='number'&&field.max==='100'),bonus=r.fields.find(field=>field.type==='number'&&field.max==='1000000000');
      assert.ok(rate);assert.ok(bonus);assert.equal(rate.value,'');assert.equal(bonus.value,'');
      const originalRole=r.selects.find(select=>select.onValueChange&&['procurement','supply_chain_manager','productionassistants'].includes(select.value))?.value;assert.ok(originalRole);
      rate.onChange({target:{value:'4.5'}});bonus.onChange({target:{value:'0'}});draw('form',props);
      await r.submitForm();
      assert.equal(updates.length,1);assert.equal(updates[0].id,employee.id);assert.equal(updates[0].payload.commission_rate_percent,4.5);assert.equal(updates[0].payload.new_customer_bonus,0);assert.equal(updates[0].payload.role,originalRole);
    }finally{close();}
  }
});

test('employee intake identifies missing fields and rejects malformed contact data without losing entered values',async()=>{
  const {r,draw,close}=await setup(),saves=[];
  const props={open:true,onOpenChange(){},employees:[],roleDefinitions:definitions,onSaved(){}};
  r.client.entities.Employee.create=async data=>{saves.push(data);return {...data,id:'new'};};
  try{
    draw('form',props);await r.flush();draw('form',props);
    await r.submitForm();let html=draw('form',props);
    assert.match(html,/staff-error-full_name/);assert.match(html,/staff-error-job_title/);assert.match(html,/staff-error-role/);
    const change=(id,value)=>r.fields.find(f=>f.id==='staff-'+id).onChange({target:{value}});
    change('full_name','  New Staff  ');change('job_title','Assistant');change('email','invalid');
    r.selects.find(s=>s.value==='').onValueChange('employee');
    draw('form',props);await r.submitForm();html=draw('form',props);
    assert.equal(saves.length,0);assert.match(html,/staff-error-email/);
    assert.equal(r.fields.find(f=>f.id==='staff-full_name').value,'  New Staff  ');
    change('email','contact@example.org');draw('form',props);await r.submitForm();
    assert.equal(saves.length,1);assert.equal(saves[0].full_name,'New Staff');assert.equal(saves[0].email,'contact@example.org');
  }finally{close();}
});
