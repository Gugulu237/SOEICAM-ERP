import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {businessDate} from '../src/lib/business-date.js';
import {customerReceivableFilter} from '../src/lib/customer-receipt-status.js';
import {createRequire} from 'node:module';
import {hookRuntime} from './helpers/commercial-ui.mjs';
const require=createRequire(import.meta.url);
const output=await build({stdin:{contents:`
  import React from 'react';
  import {renderToStaticMarkup} from 'react-dom/server';
  import Customers,{CustomerDirectory} from './src/views/Customers.jsx';
  import List from './src/components/customers/CustomerQuickList.jsx';
  import Tasks from './src/components/customers/CustomerTasks.jsx';
  import Zones from './src/components/customers/CustomerDeliveryZones.jsx';
  import MobileOverview from './src/components/customers/MobileCustomerOverview.jsx';
  import PartnerSales from './src/components/customers/PartnerSalesPanel.jsx';
  import ActivityReport from './src/components/customers/CustomerActivityReport.jsx';
  const screens={profileActivity:ActivityReport,zones:Zones,tasks:Tasks,directory:CustomerDirectory,customers:Customers,mobileOverview:MobileOverview,partnerSales:PartnerSales};
  export const render=(kind,props)=>renderToStaticMarkup(React.createElement(screens[kind]||List,props));
`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'compact-customers',setup(b){
  b.onResolve({filter:/^react$/},a=>/(CustomerActivityReport|CustomerBranchSwitcher|Customers|CustomerDirectoryFilters|CustomerQuickList|CustomerMapLinks|CustomerTasks|CustomerActionGrid|CustomerDeliveryZones|MobileCustomerHeader|PartnerSalesPanel)\.jsx$/.test(a.importer)?{path:a.importer.split(/[\\/]/).at(-1),namespace:'hooks'}:undefined);
  b.onLoad({filter:/.*/,namespace:'hooks'},({path:key})=>({resolveDir:process.cwd(),contents:"import React from "+JSON.stringify(require.resolve('react'))+";export default {...React,createElement:(tag,props,...children)=>{globalThis.__clients.capture(tag,props,children);return React.createElement(tag,props,...children);}};export const useState=v=>globalThis.__clients.state("+JSON.stringify(key)+",v),useEffect=(fn,deps)=>globalThis.__clients.effect("+JSON.stringify(key)+",fn,deps),useMemo=fn=>fn(),useCallback=fn=>fn;"}));
  const mocks={
    '@/hooks/usePhoneLayout':"export const usePhoneLayout=()=>Boolean(globalThis.__clients.phone);",
    '@/lib/customer-delivery-client':"export const customerDeliveryRequest=body=>globalThis.__clients.deliveryRequest(body);",
    '@tanstack/react-query':"export const useQuery=options=>options.queryKey?.[0]==='customer-profile-activity'?(globalThis.__clients.activityQuery=options,{data:globalThis.__clients.activity}):options.queryKey?.[0]==='customer-headquarters-delivery-balances'?{data:globalThis.__clients.headquartersBalances}:{data:{zones:[]}};",
    '@/lib/field-ops':"export const invokeFieldOps=async ()=>({data:{customers:globalThis.__clients.customers}}),errorMessage=e=>e.message;",
    '@/components/field/FieldCustomerRegistration':"export default ()=>null;",
    '@/components/customers/CustomerDeliveryPlanner':"export default ()=>null;",
    '@/components/customers/CustomerGpsDialog':"export default props=>{globalThis.__clients.gpsDialog=props;return null;};",
    '@/hooks/useCurrentUser':"export const useCurrentUser=()=>globalThis.__clients.session||({isAdmin:true,role:'admin'});",
    '@/lib/router':"import React from 'react';export const Link=({to,...props})=>React.createElement('a',{href:to,...props});export const useNavigate=()=>path=>{globalThis.__clients.navigation.push(path);globalThis.__clients.query=path.split('?')[1]||'';},useSearchParams=()=>[new URLSearchParams(globalThis.__clients.query||''),params=>{globalThis.__clients.query=params.toString();}];",
    '@/lib/navigation-context':"export const useNavigationSession=()=>null;export const usePageState=(key,value)=>globalThis.__clients.state('page:'+key,value);",
    '@/api/erpClient':`export const erp={entities:{Customer:'customers',CustomerLocation:'locations',
      SalesOrder:{aggregate:async()=>({rows:[]}),filter:async()=>({items:[]})},
      Invoice:{aggregate:async options=>globalThis.__clients.invoiceAggregate?.(options)??{rows:[]},filter:async()=>({items:globalThis.__clients.invoices||[]})}}};
      export const invalidateERPReads=()=>{};`,
    '@/lib/field-pos':"export const readAll=async entity=>globalThis.__clients[entity]||[];",
    '@/components/customers/useCustomerPaymentStatus':"export default ()=>({data:{}});",
    '@/components/customers/CustomerPaymentBadge':"export default ()=>null;",
    '@/components/customers/CustomerPaymentSummary':"export default ()=>null;",
    '@/components/customers/CustomerReceivePayment':"export default ()=>null;",
    '@/components/outlets/HotesseAssignments':"export default props=>{globalThis.__clients.assignment=props;return null;};",
    '@/components/customers/PartnerDetail':"export default props=>{globalThis.__clients.profile=props;return null;};",
    './GoogleCustomerMap':"export default props=>{globalThis.__clients.map=props;return null;};",
    'next/dynamic':"export default ()=>()=>null;",
    '@/components/ui/button':"import React from 'react';export function Button({children,...props}){globalThis.__clients.capture('button',props,children);return React.createElement('button',props,children);}",
    '@/components/ui/input':"import React from 'react';export function Input(props){globalThis.__clients.capture('input',props);return React.createElement('input',props);}"
  };
  b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'mock'}:undefined);
  b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));
}}]});
const module={exports:{}};new Function('require','module','exports',output.outputFiles[0].text)(require,module,module.exports);
const render=module.exports.render;
const customer={id:'shop',business_name:'Shop A',phone:'699001122',contact_person:'Madame Alice',address:'Entrance 4',town:'Yaoundé',gps_lat:3.85,gps_lng:11.51};

test('mobile recent invoices and desktop Sales history link to the customer invoice page in the same window',async()=>{
  const state=hookRuntime();globalThis.__clients=state;
  const partner={id:'east',parent_id:'shop',business_name:'East branch'};
  const invoice={id:'posted',customer_id:'shop',customer_name:'Shop A',invoice_number:'INV-001',invoice_date:'2026-11-13',status:'paid',total:1200};
  state.invoices=[invoice,{...invoice,id:'opening',invoice_number:'OPEN-001',opening_batch_id:'old-debt'}];
  try{
    const mobile=render('mobileOverview',{partner,sales:state.invoices});
    state.beforeRender();render('partnerSales',{partner,headquartersId:'shop'});
    await state.flush();
    state.beforeRender();const desktop=render('partnerSales',{partner,headquartersId:'shop'});
    assert.match(mobile,/href="\/customers\/east\/invoices\/posted"/);
    assert.match(desktop,/href="\/customers\/east\/invoices\/posted\?from=sales"/);
    for(const html of [mobile,desktop]){
      assert.doesNotMatch(html,/<a[^>]*(?:target="_blank"|href="\/api\/customers)[^>]*aria-label="Open invoice/);
      assert.match(html,/Open invoice INV-001/);
      assert.match(html,/OPEN-001/);
      assert.doesNotMatch(html,/invoices\/opening/);
    }
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('customer sales history recovers from a failed read and totals only posted sales invoices',async()=>{
  const state=hookRuntime();globalThis.__clients=state;
  const partner={id:'east',parent_id:'shop',business_name:'East branch'};
  const queries=[];
  let fail=true;
  const posted={id:'posted',customer_id:'shop',customer_name:'Shop A',invoice_number:'INV-001',status:'posted',payment_type:'credit',total:1200,balance:1200};
  state.invoices=[posted,
    {...posted,id:'field',invoice_number:'FIELD-CASH',payment_type:'cash',field_sale_id:'delivery',balance:39},
    {...posted,id:'opening',invoice_number:'OPEN-CASH',payment_type:'cash',opening_batch_id:'import',balance:27},
    {...posted,id:'ordinary',invoice_number:'CASH-SALE',payment_type:'cash',balance:55},
  ];
  state.invoiceAggregate=async options=>{
    queries.push(options);
    if(fail)throw Error('Temporary read error');
    return {rows:[{status:'posted',[options.sum[0]==='total'?'sum_total':'sum_balance']:1200}]};
  };
  const draw=()=>{state.beforeRender();return render('partnerSales',{partner,headquartersId:'shop'});};
  try{
    assert.match(draw(),/role="status"/);
    await state.flush();
    const error=draw();
    assert.match(error,/role="alert"[^>]*>Sales history could not load/);
    assert.doesNotMatch(error,/animate-spin|INV-001/);
    fail=false;
    state.buttons.find(button=>button.label==='Retry').onClick();
    assert.match(draw(),/role="status"/);
    await state.flush();
    const loaded=draw();
    assert.match(loaded,/Outstanding/);
    assert.match(loaded,/INV-001/);
    assert.match(loaded,/1[\s\u00a0\u202f,.]?200/);
    assert.doesNotMatch(loaded,/role="alert"|animate-spin/);
    for(const [number,balance] of [['FIELD-CASH',39],['OPEN-CASH',27],['CASH-SALE',0]]){
      const row=loaded.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g).find(item=>item.includes(number));
      const lastCell=row?.match(/<td\b[^>]*>(.*?)<\/td>/g)?.at(-1);
      assert.match(lastCell,new RegExp('>'+balance+'(?:\\D|<)'));
    }
    const balanceQuery=queries.findLast(options=>options.sum.includes('balance')).query;
    assert.deepEqual(balanceQuery.$and,[{
      $or:[{customer_id:'east'},{customer_id:'shop',location_id:'east'}],
      invoice_date:{$gte:businessDate().slice(0,7)+'-01',$lte:businessDate()},
    },customerReceivableFilter]);
    assert.deepEqual(queries.at(-1),{
      query:{$or:[{customer_id:'east'},{customer_id:'shop',location_id:'east'}],accounting_source:{$ne:'opening_balances'},status:{$in:['posted','partially_paid','paid','overdue']},invoice_date:{$gte:businessDate().slice(0,7)+'-01',$lte:businessDate()}},
      groupBy:'status',sum:['total'],
    });
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('only the branch arrow expands a group and one tap opens the chosen branch profile',async()=>{
  const state=hookRuntime();globalThis.__clients=state;state.customers=[customer,{id:'branch-a',parent_id:'shop',business_name:'East branch'},{id:'branch-b',parent_id:'shop',business_name:'West branch'}];
  const draw=()=>{state.beforeRender();return render('directory',{selectedId:new URLSearchParams(state.query).get('customer')});};
  try{draw();await state.flush();let html=draw();assert.match(html,/2 branches/);assert.doesNotMatch(html,/East branch|West branch|Add GPS|Quick review/);
    state.buttons.find(b=>b['aria-label']==='Branches for Shop A').onClick();html=draw();assert.match(html,/East branch/);assert.match(html,/West branch/);assert.doesNotMatch(html,/Madame Alice|699001122|Add GPS|Open customer profile/);
    state.buttons.find(b=>b['aria-label']==='Branches for Shop A').onClick();assert.doesNotMatch(draw(),/East branch/);
    state.buttons.find(b=>b['aria-label']==='Branches for Shop A').onClick();draw();state.buttons.find(b=>b['aria-label']==='East branch').onClick();draw();
    assert.equal(state.profile.partner.id,'branch-a');assert.equal(typeof state.profile.onReceive,'function');assert.equal(state.profile.canReportSpoilage,true);state.profile.onSale();assert.equal(state.navigation.at(-1),'/sales/new?customer=branch-a');
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('an explicitly centralized branch profile opens a sale billed to its headquarters and delivered to that branch',async()=>{
  const state=hookRuntime();globalThis.__clients=state;
  state.customers=[{...customer,financial_centralization_mode:'centralized'},{id:'branch-a',parent_id:'shop',business_name:'East branch'}];
  const draw=()=>{state.beforeRender();return render('directory',{selectedId:'branch-a'});};
  try {
    draw();await state.flush();draw();await state.flush();draw();
    assert.equal(state.profile.partner.id,'branch-a');
    state.profile.onSale();
    assert.equal(state.navigation.at(-1),'/sales/new?customer=shop&location=branch-a');
  } finally {state.cleanup();delete globalThis.__clients;}
});

test('customer cards show the group total and separate delivery totals in a filtered branch list',async()=>{
  const state=hookRuntime();globalThis.__clients=state;state.phone=true;
  state.customers=[{...customer,balance:700},{id:'branch-a',parent_id:'shop',business_name:'East branch',balance:200},{id:'branch-b',parent_id:'shop',business_name:'West branch',balance:100}];
  state.headquartersBalances=new Map([['branch-a',450],['branch-b',250]]);
  const draw=()=>{state.beforeRender();return render('directory',{});};
  try{
    draw();await state.flush();draw();
    state.controls.find(c=>c['aria-label']==='Find a customer').onChange({target:{value:'East branch'}});
    draw();
    const toggle=state.buttons.find(button=>button['aria-label']==='Branches for Shop A');
    if(!toggle['aria-expanded'])toggle.onClick();
    const html=draw();
    assert.match(html,/Group Balance <strong[^>]*>1[\s\u00a0\u202f,.]?000/);
    assert.match(html,/Total due for this branch <strong[^>]*>650/);
    assert.doesNotMatch(html,/West branch/);
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('phone directory hides raw customer and branch balances when billing details are unavailable',async()=>{
  const state=hookRuntime();
  globalThis.__clients=state;
  state.phone=true;
  state.session={role:'warehouse_manager',allowedModules:['customers']};
  state.customers=[{...customer,balance:831},{id:'annex',parent_id:'shop',business_name:'Annex',balance:432}];
  const draw=()=>{state.beforeRender();return render('directory',{});};
  try{
    draw();await state.flush();draw();
    state.buttons.find(button=>button['aria-label']==='Branches for Shop A').onClick();
    const limited=draw();
    assert.match(limited,/Shop A/);assert.match(limited,/Annex/);
    assert.doesNotMatch(limited,/831|432|Group Balance|Total due for this branch/);
    state.session={role:'cashier',allowedModules:['customers']};
    state.headquartersBalances=new Map([['annex',50]]);
    const authorized=draw();
    assert.match(authorized,/Group Balance <strong[^>]*>1[\s\u00a0\u202f,.]?263/);
    assert.match(authorized,/Total due for this branch <strong[^>]*>482/);
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('one tap opens the profile where GPS edits still save the correct outlet and update its pin',async()=>{
  const state=hookRuntime();globalThis.__clients=state;state.customers=[customer];state.locations=[{id:'east',customer_id:'shop',name:'East gate',delivery_revision:3}];
  const draw=()=>{state.beforeRender();return render('directory',{selectedId:new URLSearchParams(state.query).get('customer')});};
  try{
    draw();await state.flush();assert.doesNotMatch(draw(),/Add GPS|Update GPS|Quick review/);state.buttons.find(b=>b['aria-label']==='Shop A').onClick();draw();
    assert.equal(state.profile.partner.id,'shop');state.profile.onEditGps(state.profile.partner,state.profile.locationsByCustomer.shop[0]);draw();
    assert.equal(state.gpsDialog.customer.id,'shop');assert.equal(state.gpsDialog.location.id,'east');
    state.gpsDialog.onSaved({kind:'location',record:{id:'east',gps_lat:3.9,gps_lng:11.6,gps_accuracy_m:7,delivery_revision:4}});
    assert.match(draw(),/GPS location saved/);assert.equal(state.profile.locationsByCustomer.shop[0].gps_lat,3.9);assert.equal(state.profile.locationsByCustomer.shop[0].id,'east');assert.equal(customer.gps_lat,3.85);
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('direct-open customer profiles keep GPS mutation unavailable to drivers and inactive accounts',async()=>{
  for(const session of [{role:'driver',employee:{id:'driver',status:'active'}},{role:'employee',employee:{id:'staff',status:'inactive'}},{role:'admin',loading:true}]){
    const state=hookRuntime();globalThis.__clients=state;state.session=session;state.customers=[customer];
    const draw=()=>{state.beforeRender();return render('directory',{selectedId:new URLSearchParams(state.query).get('customer')});};
    try{draw();await state.flush();draw();state.buttons.find(b=>b['aria-label']==='Shop A').onClick();draw();assert.equal(state.profile.partner.id,'shop');assert.equal(state.profile.onEditGps,undefined);}
    finally{state.cleanup();delete globalThis.__clients;}
  }
});

test('customer activity cards open the supporting records for the same branch, point and date range',()=>{
  const state=hookRuntime();globalThis.__clients=state;
  const active={from:'2025-01-01',to:'2025-01-31'};
  state.activity={branches:[{id:'shop',name:'Shop A',address:'Main road',points:[]},{id:'east',name:'Branch East',points:[]}],
    totals:{sales:999,outstanding:300,deliveries:1,confirmed_retail:100},finance:{sales:[{id:'s',reference:'INV-7',date:active.from,customer_id:'east',source:'Invoice',amount:999,invoice_id:'inv7'}],
    invoices:[{id:'inv7',reference:'INV-7',date:active.from,customer_id:'east',amount:999,balance:300,status:'partially_paid',printable:true}]},
    deliveries:[{id:'d',reference:'DEL-5',date:active.to,customer_id:'east',lines:[{name:'Milk',quantity:10,unit:'cups'}]}],
    delivered_products:[{id:'milk',name:'Milk',quantity:10,unit:'cups'}],
    daily:[{id:'retail1',employee:'Alice',confirmed:true,amount:100,date:active.to,customer_id:'east',lines:[]}]};
  let chosen;
  const draw=()=>{state.beforeRender();return render('profileActivity',{customer,period:active,locationId:'point-a',onSelect:id=>{chosen=id;}});};
  try {
    assert.match(draw(),/href="\/customers\/shop\/invoices\/inv7\?from=activity"/);
    assert.deepEqual(state.activityQuery.queryKey,['customer-profile-activity','shop','point-a',active.from,active.to]);
    state.buttons.find(b=>b['aria-label']?.startsWith('Outstanding on period invoices')).onClick();
    assert.match(draw(),/Partially paid/i);
    state.buttons.find(b=>b['aria-label']?.startsWith('Deliveries')).onClick();
    assert.match(draw(),/DEL-5/);assert.match(draw(),/Quantities delivered by product/);
    state.buttons.find(b=>b['aria-label']?.startsWith('Confirmed retail sales')).onClick();
    assert.match(draw(),/Alice/);assert.doesNotMatch(draw(),/DEL-5/);
    state.buttons.find(b=>b.label==='Branch East').onClick();assert.equal(chosen,'east');
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('customer profiles switch between visible branches and headquarters while retaining the selected report',async()=>{
  const state=hookRuntime();globalThis.__clients=state;
  const east={id:'east',parent_id:'shop',business_name:'East branch'};
  const west={id:'west',parent_id:'shop',business_name:'West branch'};
  state.customers=[customer,east,west,{id:'elsewhere',business_name:'Unrelated shop'},
    {...west,id:'removed',business_name:'Removed branch',customer_removed_at:'2026-10-01'}];
  state.session={role:'admin',user:{role:'admin'},isAdmin:true};
  state.query='view=list&customer=east&tab=sales';
  const draw=()=>{state.beforeRender();return render('directory',{selectedId:new URLSearchParams(state.query).get('customer')});};
  try{
    draw();await state.flush();draw();await state.flush();const html=draw();
    assert.match(html,/Shop A/);assert.match(html,/West branch/);assert.doesNotMatch(html,/Unrelated shop|Removed branch/);
    let switcher=state.controls.find(c=>c['aria-label']==='Customer and branches');
    assert.equal(switcher.value,'east');
    switcher.onChange({target:{value:'west'}});draw();
    assert.equal(state.profile.partner.id,'west');assert.equal(state.assignment.customerId,'west');
    assert.equal(new URLSearchParams(state.query).get('tab'),'sales');
    switcher=state.controls.find(c=>c['aria-label']==='Customer and branches');
    switcher.onChange({target:{value:'shop'}});draw();
    assert.equal(state.profile.partner.id,'shop');assert.equal(state.assignment.customerId,'shop');
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('commercial branch navigation uses only the customer records returned for the agent',async()=>{
  const state=hookRuntime();globalThis.__clients=state;
  state.session={role:'commercial',employee:{id:'agent',status:'active'}};
  state.query='customer=east';
  state.customers=[{id:'west',parent_id:'hidden-hq',business_name:'West branch'},
    {id:'east',parent_id:'hidden-hq',business_name:'East branch'},
    {id:'elsewhere',parent_id:'other-group',business_name:'Unrelated shop'}];
  const draw=()=>{state.beforeRender();return render('tasks',{});};
  try{
    draw();await state.flush();const html=draw();
    assert.match(html,/West branch/);assert.doesNotMatch(html,/hidden-hq|Unrelated shop/);
    const switcher=state.controls.find(c=>c['aria-label']==='Customer and branches');
    switcher.onChange({target:{value:'hidden-hq'}});assert.equal(new URLSearchParams(state.query).get('customer'),'east');
    switcher.onChange({target:{value:'west'}});draw();assert.equal(new URLSearchParams(state.query).get('customer'),'west');
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('customer menu shows the sales by customer report to staff with reporting access',()=>{
  const state=hookRuntime();globalThis.__clients=state;
  const draw=session=>{state.session=session;state.beforeRender();return render('customers',{});};
  try{
    assert.match(draw({role:'admin'}),/href="\/sales-reports\?report=customers"/);
    assert.match(draw({role:'employee',allowedModules:['customers','sales_reports']}),/Sales by customer/);
    assert.doesNotMatch(draw({role:'employee',allowedModules:['customers']}),/Sales by customer/);
    assert.doesNotMatch(draw({role:'commercial',employee:{id:'agent'}}),/Sales by customer/);
    assert.doesNotMatch(draw({role:'admin',principalRole:'employee',allowedModules:['customers']}),/Sales by customer/);
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('customer names open immediately without exposing preview details or a GPS action',()=>{
  const state=hookRuntime();globalThis.__clients=state;const opened=[];let disabled=false;
  const draw=()=>{state.beforeRender();return render('list',{customers:[customer],disabled,onOpen:c=>opened.push(c.id)});};
  try{
    assert.doesNotMatch(draw(),/699001122|Madame Alice|Entrance 4|View map|Add GPS|Quick review/);
    const name=state.buttons.find(b=>b['aria-label']==='Shop A');assert.equal(name['aria-expanded'],undefined);name.onClick();assert.deepEqual(opened,['shop']);assert.doesNotMatch(draw(),/Madame Alice|Close quick review/);
    disabled=true;draw();const blocked=state.buttons.find(b=>b['aria-label']==='Shop A');assert.equal(blocked.disabled,true);blocked.onClick();assert.deepEqual(opened,['shop']);
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('only one branch list expands and pagination preserves direct customer navigation',()=>{
  const state=hookRuntime();globalThis.__clients=state;const opened=[];
  const rows=[customer,{...customer,id:'second',business_name:'Shop B'},...Array.from({length:40},(_,i)=>({id:'extra-'+i,business_name:'Extra '+i}))];
  const draw=()=>{state.beforeRender();return render('list',{customers:rows,branchCounts:{shop:2,second:1},renderBranches:c=>'Branches of '+c.id,onOpen:c=>opened.push(c.id)});};
  try{
    assert.doesNotMatch(draw(),/>Extra 39</);state.buttons.find(b=>b['aria-label']==='Shop A').onClick();assert.deepEqual(opened,['shop']);assert.equal(state.buttons.filter(b=>b['aria-expanded']===true).length,0);
    state.buttons.find(b=>b['aria-label']==='Branches for Shop A').onClick();draw();state.buttons.find(b=>b['aria-label']==='Branches for Shop B').onClick();const html=draw();
    assert.equal(state.buttons.filter(b=>b['aria-expanded']===true).length,1);assert.doesNotMatch(html,/Branches of shop/);assert.match(html,/Branches of second/);
    state.buttons.find(b=>b.label==='Show more customers').onClick();assert.match(draw(),/>Extra 39</);state.buttons.find(b=>b['aria-label']==='Extra 39').onClick();assert.equal(opened.at(-1),'extra-39');
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('customer directory hides deleted records, searches contacts, and opens a full profile with its branch context',async()=>{
  const state=hookRuntime();globalThis.__clients=state;
  state.customers=[customer,{id:'branch',parent_id:'shop',business_name:'Annex',phone:'677112233'},{id:'deleted',business_name:'Removed shop',customer_removed_at:'2026-10-01'}];
  state.locations=[{id:'branch-entrance',customer_id:'branch',name:'East gate'}];
  const draw=()=>{state.beforeRender();return render('directory',{view:'list',options:[{value:'list',label:'Customers'}],setView:()=>{},selectedId:new URLSearchParams(state.query).get('customer')});};
  try{
    draw();await state.flush();assert.doesNotMatch(draw(),/Removed shop|699001122/);
    state.controls.find(c=>c['aria-label']==='Find a customer').onChange({target:{value:'677112233'}});draw();
    assert.ok(state.buttons.some(b=>b['aria-label']==='Shop A'));if(!state.buttons.some(b=>b['aria-label']==='Annex')){state.buttons.find(b=>b['aria-label']==='Branches for Shop A').onClick();draw();}state.buttons.find(b=>b['aria-label']==='Annex').onClick();draw();
    assert.equal(new URLSearchParams(state.query).get('customer'),'branch');
    assert.equal(state.profile.partner.id,'branch');assert.equal(state.profile.parentPartner.id,'shop');assert.equal(state.profile.locationsByCustomer.branch[0].name,'East gate');
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('customer landing shows four tiles without loading customer records, and each tile opens its own screen',async()=>{
  const state=hookRuntime();globalThis.__clients=state;state.customers=[customer];
  const draw=()=>{state.beforeRender();return render('customers',{});};
  try{
    let html=draw();await state.flush();assert.deepEqual(state.buttons.map(b=>b['aria-label']),['View customers','Delivery zones','Map','Add customer']);assert.doesNotMatch(html,/Shop A|Find a customer|Customer view/);
    state.buttons.find(b=>b['aria-label']==='View customers').onClick();draw();await state.flush();html=draw();assert.match(html,/Shop A/);assert.doesNotMatch(html,/Customer view|Customer sections/);
    state.buttons.find(b=>b["aria-label"]==='Customers menu').onClick();draw();await state.flush();draw();assert.equal(state.navigation.at(-1),'/customers');
    state.buttons.find(b=>b['aria-label']==='Delivery zones').onClick();html=draw();assert.equal(new URLSearchParams(state.query).get('view'),'zones');assert.doesNotMatch(html,/Find a customer|Customer sections/);
    state.buttons.find(b=>b["aria-label"]==='Customers menu').onClick();draw();state.buttons.find(b=>b['aria-label']==='Map').onClick();draw();assert.equal(new URLSearchParams(state.query).get('view'),'map');
    state.buttons.find(b=>b["aria-label"]==='Customers menu').onClick();draw();state.buttons.find(b=>b['aria-label']==='Add customer').onClick();assert.equal(state.navigation.at(-1),'/customers/new');
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('legacy customer links still open the compact directory and direct profile links do not land on the menu',async()=>{
  for(const query of ['view=table','view=removed','view=acquisitions','view=report','view=visual','customer=shop','view=visual&customer=shop']){
    const state=hookRuntime();globalThis.__clients=state;state.query=query;state.customers=[customer];
    const draw=()=>{state.beforeRender();return render('customers',{});};
    try{const pending=draw();assert.equal((pending.match(/data-page-back=/g)||[]).length,1);await state.flush();draw();await state.flush();const html=draw();
      assert.doesNotMatch(html,/Customer sections|Customer view|Deleted customers|Group report|Acquisition review|>Table</);
      assert.equal((html.match(/data-page-back=/g)||[]).length,1);
      assert.equal(state.buttons.find(b=>b['data-page-back']!==undefined)['aria-label'],query.includes('customer=')?'Back to customers':'Customers menu');
      if(query.includes('customer='))assert.equal(state.profile.partner.id,'shop');else assert.match(html,/Shop A/);
    }finally{state.cleanup();delete globalThis.__clients;}
  }
});

test('sales-agent customer tiles preserve field registration and zone restrictions while auth loads',()=>{
  const state=hookRuntime();globalThis.__clients=state;state.session={role:'commercial',loading:true};
  const draw=()=>{state.beforeRender();return render('customers',{});};
  try{assert.match(draw(),/Loading customers/);assert.equal(state.buttons.length,0);state.session.loading=false;draw();assert.deepEqual(state.buttons.map(b=>b['aria-label']),['View customers','Map']);
    state.session.employee={id:'agent',status:'active'};draw();assert.deepEqual(state.buttons.map(b=>b['aria-label']),['View customers','Map','Add customer']);
    state.buttons.find(b=>b['aria-label']==='Add customer').onClick();assert.equal(state.query,'view=list&new=1');assert.equal(state.navigation.length,0);
    state.query='view=zones';assert.match(draw(),/Customer sections/);
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('sales agents open customer profiles with one tap while retaining field actions',async()=>{
  const state=hookRuntime();globalThis.__clients=state;state.customers=[customer];
  state.session={isAdmin:false,role:'commercial',employee:{id:'agent',status:'active'},loading:false};
  const draw=()=>{state.beforeRender();return render('tasks',{});};
  try{
    draw();await state.flush();assert.doesNotMatch(draw(),/699001122/);
    state.buttons.find(b=>b['aria-label']==='Shop A').onClick();draw();
    assert.equal(new URLSearchParams(state.query).get('customer'),'shop');
    assert.ok(state.buttons.some(b=>b.label==='Update GPS'));
    state.buttons.find(b=>b['aria-label']==='Register sales').onClick();
    assert.equal(state.navigation.at(-1),'/commercial?section=pos&new=1&customer=shop');
    state.buttons.find(b=>b["aria-label"]==='Back to customers').onClick();draw();assert.equal(new URLSearchParams(state.query).get('customer'),null);assert.ok(state.buttons.some(b=>b['aria-label']==='Shop A'));
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('delivery zones opens a customer directly and retains precise point selection and assignment',async()=>{
  const state=hookRuntime();globalThis.__clients=state;const opened=[],writes=[];
  const data={points:[{...customer,id:'customer:shop',customer_id:'shop',record_id:'shop',kind:'customer',delivery_revision:2,gps_status:'ready'},{id:'location:east',customer_id:'branch',record_id:'east',kind:'location',business_name:'Branch entrance',delivery_revision:4,gps_status:'missing'}],zones:[{id:'north',name:'North',is_active:true}],coverage:{total:2,unassigned:2,zones:[]},routes:[],policy:{maxAccuracy:30},revision:1};
  state.deliveryRequest=async body=>{if(body.action==='customerDeliveryWorkspace')return data;writes.push(body);return {updated:body.points.length};};
  const draw=()=>{state.beforeRender();return render('zones',{onOpenCustomer:id=>opened.push(id)});};
  try{
    draw();await state.flush();const html=draw();assert.doesNotMatch(html,/Quick review|Add GPS|Open customer profile/);state.buttons.find(b=>b['aria-label']==='Shop A').onClick();assert.deepEqual(opened,['shop']);assert.equal(state.controls.filter(c=>c.type==='checkbox').length,0);
    state.buttons.find(b=>b.label==='Select customers').onClick();draw();state.controls.find(c=>c['aria-label']==='Select Branch entrance').onChange({target:{checked:true}});draw();
    assert.ok(state.buttons.some(b=>b.label==='Delivery details'));assert.deepEqual(opened,['shop'],'checkbox selection must not open another profile');
    state.controls.find(c=>c['aria-label']==='Assign selected to zone').onChange({target:{value:'north'}});draw();await state.buttons.find(b=>b.label==='Assign selected').onClick();
    assert.deepEqual(writes,[{action:'assignDeliveryZone',zoneId:'north',points:[{kind:'location',recordId:'east',revision:4}]}]);
  }finally{state.cleanup();delete globalThis.__clients;}
});


test('phone directory uses compact actions, real zone filters and acquisition-agent search',async()=>{
  const state=hookRuntime();globalThis.__clients=state;state.phone=true;
  state.customers=[{...customer,acquired_by_name:'Finder Alice'},{id:'other',business_name:'Other shop',acquired_by_name:'Finder Bob'}];
  const draw=()=>{state.beforeRender();return render('customers',{});};
  try{
    draw();await state.flush();let html=draw();assert.match(html,/Shop A/);assert.doesNotMatch(html,/Customer sections|View customers|Customer neighbourhoods/);
    assert.ok(state.buttons.some(button=>button['aria-label']==='Map'));assert.ok(state.buttons.some(button=>button['aria-label']==='Add customer'));
    state.controls.find(control=>control['aria-label']==='Find a customer').onChange({target:{value:'Finder Alice'}});html=draw();assert.match(html,/Shop A/);assert.doesNotMatch(html,/Other shop/);
    assert.match(html,/1 matching record/);state.buttons.find(button=>button.label==='Clear filters').onClick();html=draw();assert.match(html,/Other shop/);assert.match(html,/2 matching records/);
    state.buttons.find(button=>button['aria-label']==='Add customer').onClick();assert.equal(state.navigation.at(-1),'/customers/new');
  }finally{state.cleanup();delete globalThis.__clients;}
});

test('phone commercial profile retains scoped actions and never invents unavailable invoice totals',async()=>{
  const state=hookRuntime();globalThis.__clients=state;state.phone=true;state.query='customer=shop';
  state.session={role:'commercial',isAdmin:false,employee:{id:'agent',status:'active'}};state.customers=[{...customer,registered_by_name:'Actual registrar'}];
  const draw=()=>{state.beforeRender();return render('tasks',{directory:true});};
  try{
    draw();await state.flush();const html=draw();assert.match(html,/data-mobile-customer-profile/);assert.match(html,/Customer tools and details/);assert.match(html,/Sales history is not available in this customer workspace/);assert.doesNotMatch(html,/Find a customer|Search name, phone|Acquired by<|3.5%/);
    assert.match(html,/Registered by/);assert.match(html,/Actual registrar/);assert.match(html,/data-mobile-action-bar/);
  }finally{state.cleanup();delete globalThis.__clients;}
});
