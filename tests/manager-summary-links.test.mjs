import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require=createRequire(import.meta.url);
const mocks={
  'next/dynamic':"import React from 'react';import Documents from '@/components/sales/DashboardSalesDocuments';export default ()=>props=>props.kind?React.createElement(Documents,props):null;",
  '@/lib/router':"import React from 'react';export const Link=({to,children,...rest})=>React.createElement('a',{href:to,...rest},children);export const useNavigate=()=>url=>globalThis.gm.navigation.push(url),useSearchParams=()=>[new URLSearchParams(globalThis.gm.query),()=>{}];",
  '@/hooks/useMenuBack':"export const useMenuBack=parent=>()=>globalThis.gm.navigation.push(parent);",
  '@/hooks/usePhoneLayout':"export const usePhoneLayout=()=>false;",
  '@/hooks/useCurrentUser':"export const useCurrentUser=()=>globalThis.gm.user;",
  '@/lib/business-date':"export const businessDate=()=> '2026-11-10';",
  '@/lib/localization':"export const useLocaleRender=()=>null;",
  '@/api/erpClient':"export const erp={entities:{Invoice:'Invoice',FieldSale:'FieldSale'}};",
  '@/lib/field-pos':"export const readAll=async(entity,query,sort)=>{globalThis.gm.reads.push({entity,query,sort});return globalThis.gm[entity];};",
  '@/components/shared/DataTable':"export default props=>{globalThis.gm.table=props;return null;};",
  '@/components/shared/PageHeader':"import React from 'react';export default props=>{globalThis.gm.back=props.back;return React.createElement('h1',null,props.title);};",
};
for(const leaf of ['@/views/Approvals','@/views/OutletReports','@/components/sales/FieldSalesPanel','@/components/sales/InvoiceWorkspace','./ManagerReceivables','./MobileManagerHome','./ManagementQuickReports','@/components/shared/MobileInfo','@/components/shared/HelpNotice','@/components/shared/ProductThumb','@/components/sales/PromotionExchangeHistory','@/components/sales/CompanySalesRegister']){
  mocks[leaf]='export default ()=>null;';
}
const result=await build({
  stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
    import React from 'react';
    import {renderToStaticMarkup} from 'react-dom/server';
    import Manager from './src/components/home/ManagerHome.jsx';
    import {WorkspaceAccess} from './src/components/home/WorkspaceAccess.jsx';
    import Sales from './src/views/Sales.jsx';
    export const home=(data,options={})=>renderToStaticMarkup(<WorkspaceAccess modules={globalThis.gm.user.allowedModules}><Manager data={data} {...options}/></WorkspaceAccess>);
    export const sales=()=>renderToStaticMarkup(<Sales/>);
  `},
  bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'manager-fixture',setup(b){
    b.onResolve({filter:/^react$/},a=>a.importer.endsWith('DashboardSalesDocuments.jsx')?{path:'documents',namespace:'hooks'}:undefined);
    b.onLoad({filter:/.*/,namespace:'hooks'},()=>({resolveDir:process.cwd(),contents:`import React from ${JSON.stringify(require.resolve('react'))};export default React;export const useState=v=>globalThis.gm.state('documents',v),useEffect=(fn,deps)=>globalThis.gm.effect('documents',fn,deps);`}));
    b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));
  }}],
});
const mod={exports:{}};
new Function('require','module','exports',result.outputFiles[0].text)(require,mod,mod.exports);
const {home,sales}=mod.exports;
const day='2026-11-10',month='2026-11-01';
const invoice={id:'INV/1',invoice_date:day,status:'paid',total:85.25};
const field={id:'FS/1',transaction_date:day,status:'approved_posted',journal_id:'j',invoice_id:invoice.id,total:50.25};
function setup(){
  const r=hookRuntime();
  r.user={role:'admin',principalRole:'admin',allowedModules:['sales','commercial','accounting']};
  r.Invoice=[invoice,{...invoice,id:'earlier',invoice_date:month,total:20},{...invoice,status:'draft'},{...invoice,opening_batch_id:'opening'},{...invoice,invoice_date:'2026-10-31'}];
  r.FieldSale=[field,{...field,id:'earlier',transaction_date:month,total:10},{...field,status:'submitted'},{...field,journal_id:' '},{...field,transaction_date:'2026-11-11'}];
  r.reads=[];
  globalThis.gm=r;
  return {r,data:{date:day,monthStart:month,invoices:r.Invoice,recordedFieldSales:r.FieldSale,accounts:[{balance:60.25}]}};
}
function links(html){return [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(m=>({url:m[1].replaceAll('&amp;','&'),text:m[2].replace(/<[^>]+>/g,'')}));}

test('desktop GM figures open the same posted documents and inclusive business dates through to the original record',async()=>{
  for(const [tab,from,amount,ids] of [['invoices',day,85.25,[invoice.id]],['invoices',month,105.25,[invoice.id,'earlier']],['field',day,50.25,[field.id]],['field',month,60.25,[field.id,'earlier']]]){
    const {r,data}=setup();
    try{
      const anchors=links(home(data));
      const card=anchors.find(a=>a.url==='/sales?tab='+tab+'&scope=posted&from='+from+'&to='+day);
      assert.ok(card);assert.ok(card.text.includes(amount+' FCFA'));
      assert.ok(anchors.some(a=>a.url==='/accounting/treasury?view=active-accounts'&&a.text.includes('60.25 FCFA')));
      assert.ok(anchors.some(a=>a.url==='/accounting/receivables?balance=open&dueAsOf='+day));
      r.query=card.url.split('?')[1];r.beforeRender();sales();await r.flush();r.beforeRender();
      assert.ok(sales().includes(amount+' FCFA'));assert.deepEqual(r.table.data.map(row=>row.id),ids);
      const entity=tab==='invoices'?'Invoice':'FieldSale',dateKey=tab==='invoices'?'invoice_date':'transaction_date';
      assert.equal(r.reads.length,1);assert.equal(r.reads[0].entity,entity);assert.deepEqual(r.reads[0].query[dateKey],{$gte:from,$lte:day});
      assert.equal(r.reads[0].sort,'-'+dateKey);
      r.table.onRowClick(r.table.data[0]);assert.equal(r.navigation.pop(),(tab==='invoices'?'/sales/invoices/INV%2F1':'/field-review/FS%2F1')+'?scope=posted&from='+from+'&to='+day);
      r.back.onClick();assert.equal(r.navigation.pop(),'/');
    }finally{r.cleanup();delete globalThis.gm;}
  }
});

test('GM previews and loading tiles stay read-only; scoped routes enforce native permissions and valid date ranges before reading',()=>{
  const {r,data}=setup();
  try{
    for(const options of [{preview:true},{loading:true}])assert.equal(links(home(data,options)).length,0);
    r.user.allowedModules=['sales'];const anchors=links(home(data));assert.equal(anchors.length,2);assert.ok(anchors.every(a=>a.url.includes('tab=invoices')));
    r.query='tab=field&scope=posted&from='+month+'&to='+day;assert.match(sales(),/Access denied/);
    r.query='tab=invoices&scope=posted&from='+month+'&to='+day;r.user.allowedModules=[];assert.match(sales(),/Access denied/);
    r.user.allowedModules=['sales','commercial'];r.user.principalRole='warehouse_manager';assert.match(sales(),/Access denied/);
    r.user.principalRole='admin';r.query='tab=invoices&scope=posted&from=2026-11-30&to=2026-11-31';assert.match(sales(),/Choose a valid date range/);
    assert.deepEqual(r.reads,[]);
  }finally{r.cleanup();delete globalThis.gm;}
});
