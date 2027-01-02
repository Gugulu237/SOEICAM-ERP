import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {hookRuntime} from './helpers/commercial-ui.mjs';
import {buildProductSalesReport} from '../src/lib/product-sales-report.js';
const require=createRequire(import.meta.url);
const result=await build({stdin:{contents:"import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Register from './src/components/sales/CompanySalesRegister.jsx';export const render=()=>renderToStaticMarkup(React.createElement(Register,{onOpenReports:period=>globalThis.__salesReport.reportPeriod=period,initialReport:globalThis.__salesReport.initialReport,initialPeriod:globalThis.__salesReport.initialPeriod,reportPage:globalThis.__salesReport.reportPage,readOnly:globalThis.__salesReport.reportPage}));",resolveDir:process.cwd(),loader:'jsx'},bundle:true,format:'cjs',platform:'node',write:false,plugins:[{name:'company-sales-report-flow',setup(b){
 b.onResolve({filter:/^react$/},a=>/(CompanySalesRegister|MobileSalesRegister|SalesReportExplorer|SalesTransactionItems|SalesPeriodSummary|AccountingPeriodPicker)\.jsx$/.test(a.importer)?{path:a.importer,namespace:'hooks'}:undefined);
 b.onLoad({filter:/.*/,namespace:'hooks'},a=>({resolveDir:process.cwd(),contents:`import React from ${JSON.stringify(require.resolve('react'))};const key=${JSON.stringify(a.path)};export default {...React,createElement:(tag,props,...children)=>{globalThis.__salesReport.capture(tag,props,children);return React.createElement(tag,props,...children);}};export const useId=()=>key,useState=v=>globalThis.__salesReport.state(key,v),useEffect=(fn,d)=>globalThis.__salesReport.effect(key,fn,d),useMemo=fn=>fn();`}));
 const mocks={
  '@/hooks/usePhoneLayout':'export const usePhoneLayout=()=>!!globalThis.__salesReport.phone;',
  '@/hooks/useCurrentUser':'export const useCurrentUser=()=>({role:"admin",isAdmin:true});',
  '@/lib/router':'export const useNavigate=()=>path=>globalThis.__salesReport.navigation.push(path),useSearchParams=()=>[new URLSearchParams(globalThis.__salesReport.query||"")];',
  '@/lib/navigation-context':'export const usePageState=(key,value)=>globalThis.__salesReport.state("page:"+key,key.startsWith("company-sales:")?globalThis.__salesReport.period:value);',
  '@/api/erpClient':'export const erp={entities:{SalesOrder:{}}};',
  '@/lib/field-pos':'export const roundMoney=value=>Math.round(value*100)/100,readAll=async()=>[];',
  '@/lib/field-ops':'export const errorMessage=error=>error.message,invokeFieldOps=async body=>{const fixture=globalThis.__salesReport;fixture.calls.push(body);if(body.transactionId){const detail=fixture.detail?.[body.transactionId];if(!detail)throw Error("Unknown transaction");return {data:structuredClone(detail)};}const data=structuredClone(fixture.response);if(!body.includeProducts)delete data.product_report;return {data};};',
  '@/components/shared/LearnMore':'import React from "react";export default ({children})=>React.createElement("div",null,children);',
  '@/components/shared/ReportExport':'import React from "react";export default props=>{globalThis.__salesReport.exports.push(props);return React.createElement("button",{disabled:props.disabled},"Export report");};',
  '@/components/shared/ProductThumb':'import React from "react";export default ({product={}})=>React.createElement("img",{src:product.image_url||undefined,alt:product.name||"Product"});',
  '@/components/shared/DataTable':'import React from "react";export default props=>{globalThis.__salesReport.tables.set(props.stateKey||"legacy",props);if(globalThis.__salesReport.phone&&props.mobileRow)return React.createElement("div",{"data-mobile-table":true},props.data.map((row,index)=>React.createElement(React.Fragment,{key:row.id||row.key||index},props.mobileRow(row,props.onRowClick?()=>props.onRowClick(row):undefined))));return React.createElement("table",null,React.createElement("tbody",null,props.data.map((row,index)=>React.createElement("tr",{key:row.id||row.key||index,onClick:props.onRowClick?()=>props.onRowClick(row):undefined},props.columns.map(column=>React.createElement("td",{key:column.key},column.render?column.render(row[column.key],row):row[column.key]??""))))));};',
  '@/components/ui/button':'import React from "react";export const Button=({children,variant,size,...props})=>{globalThis.__salesReport.capture("button",props,children);return React.createElement("button",props,children);};',
  '@/components/ui/input':'import React from "react";export const Input=props=>{globalThis.__salesReport.capture("input",props,[]);return React.createElement("input",props);};',
 };
 b.onResolve({filter:/^\.\/SalesVolumeChart$/},()=>({path:'chart',namespace:'chart'}));b.onLoad({filter:/.*/,namespace:'chart'},()=>({contents:'export default ()=>null;'}));
 b.onResolve({filter:/^@\//},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));
}}]});const module={exports:{}};new Function('require','module','exports',result.outputFiles[0].text)(require,module,module.exports);const render=module.exports.render;
const rows=[{id:'field:f1',source:'Commercial supply',document_id:'f1',document_number:'FS-1',invoice_id:'i1',customer_id:'a',customer_name:'Same name',commercial_id:'agent',commercial_name:'Seller',date:'2026-10-01',subtotal:100,tax:10,total:110,collected:40,journal_id:'j1',journal_number:'JV-1'},{id:'invoice:i2',source:'Invoice',document_id:'i2',document_number:'INV-2',customer_id:'a',customer_name:'Same name',commercial_id:'agent',commercial_name:'Seller',date:'2026-10-01',subtotal:200,tax:20,total:220,collected:220,journal_id:'j2',journal_number:'JV-2'},{id:'invoice:i3',source:'Invoice',document_id:'i3',document_number:'INV-3',customer_id:'b',customer_name:'Same name',date:'2026-10-02',subtotal:50,tax:0,total:50,collected:0,journal_id:'j3',journal_number:'JV-3'}];
const productReport=buildProductSalesReport({rows,invoices:[{id:'i2',price_includes_vat:false},{id:'i3',price_includes_vat:false}],fieldSales:[{id:'f1',price_includes_vat:false}],invoiceLines:[{id:'l2',invoice_id:'i2',product_id:'p',product_name:'Yoghurt',unit:'ea',quantity:4,unit_price:50,discount_amount:0,tax_amount:20,total:220},{id:'l3',invoice_id:'i3',product_id:'milk',product_name:'Milk',unit:'kg',quantity:1,unit_price:50,discount_amount:0,tax_amount:0,total:50}],fieldLines:[{id:'l1',field_sale_id:'f1',product_id:'p',product_name:'Yoghurt',unit:'ea',quantity:2,unit_price:50,discount:0,tax_amount:10,line_total:100}],products:[{id:'p',name:'Yoghurt',image_url:'/real.png'},{id:'milk',name:'Milk'}]});
function setup(phone=false){const r=hookRuntime();r.phone=phone;r.period={from:'2026-10-01',to:'2026-10-18'};r.calls=[];r.exports=[];r.tables=new Map();r.response={rows,totals:{count:3,net:350,tax:30,sales:380},overview:{cash_sales:260,credit_sales:120,pending_amount:600,pending_count:1,overdue_amount:600,pending:[{id:'old',invoice_id:'old',document_id:'old',source:'Invoice',document_number:'OLD',date:'2025-01-01',due_date:'2025-01-30',balance:600,journal_id:'old-j',journal_number:'JV-OLD'}],daily:[]},report_access:{open_journals:true,open_invoices:true,open_field_sales:true},product_report:productReport};globalThis.__salesReport=r;const oldWindow=globalThis.window,oldDocument=globalThis.document;globalThis.window={setInterval:()=>1,clearInterval(){},addEventListener(){},removeEventListener(){}};globalThis.document={hidden:false,addEventListener(){},removeEventListener(){}};const draw=()=>{r.beforeRender();r.tables.clear();r.exports=[];return render();};return {r,draw,async ready(){draw();for(let i=0;i<3;i++){await r.flush();draw();}return draw();},close(){r.cleanup();globalThis.window=oldWindow;globalThis.document=oldDocument;delete globalThis.__salesReport;}};}

test('the customer management report shortcut opens grouped posted sales on mobile and desktop',async()=>{
 for(const phone of [true,false]){
  const f=setup(phone);
  f.r.reportPage=true;
  f.r.initialReport='customers';
  try{
   await f.ready();
   if(phone)assert.equal(f.r.controls.find(control=>control['aria-label']==='Sales report').value,'customers');
   else assert.equal(f.r.buttons.find(button=>button.label==='By customer')['aria-pressed'],true);
   assert.equal(f.r.tables.get('company-sales-group-customers').data.length,2);
  }finally{f.close();}
 }
});

function saleItemsFixture() {
 const invoice=rows.find(row=>row.id==='invoice:i2');
 const field=rows.find(row=>row.id==='field:f1');
 return {
  [invoice.id]:{
   transaction:invoice,
   items:[
    {id:'line-nature',product_name:'YOLA Nature 250g',quantity:2,unit:'cups',unit_price:60,subtotal:115,tax:11.5,total:126.5,discount:5},
    {id:'line-fraise',product_name:'YOLA Fraise 330g',quantity:3,unit:'bottles',unit_price:30,subtotal:85,tax:8.5,total:93.5,discount:5},
   ],
   issues:[],
  },
  [field.id]:{
   transaction:field,items:[],
   issues:[{reason:'Saved product lines are unavailable for this document.',blocking:true}],
  },
 };
}

function clickReportedSale(f,documentNumber) {
 const table=f.r.tables.get('company-sales-transactions-total');
 const row=table.data.find(transaction=>transaction.document_number===documentNumber);
 assert.ok(row,documentNumber+' should be visible');
 if(f.r.phone) {
  const button=f.r.buttons.find(control=>control['aria-label']==='View sale: '+documentNumber);
  assert.ok(button,'the mobile transaction must have an accessible sale action');
  button.onClick();
 } else {
  assert.equal(typeof table.onRowClick,'function','the desktop transaction must open its sale');
  table.onRowClick(row);
 }
}

test('opening a reported sale shows its saved items, quantities, prices and contributions on both layouts',async()=>{
 for(const phone of [false,true]) {
  const f=setup(phone);
  f.r.reportPage=true;
  f.r.initialReport=phone?'customers':'summary';
  f.r.response.report_access={};
  f.r.detail=saleItemsFixture();
  try {
   await f.ready();
   if(phone) {
    const customers=f.r.tables.get('company-sales-group-customers');
    customers.onRowClick(customers.data.find(row=>row.id==='a'));
    f.draw();
   }
   assert.equal(f.r.calls.some(call=>call.transactionId),false);
   clickReportedSale(f,'INV-2');
   const html=await f.ready();
   const detailCalls=f.r.calls.filter(call=>call.transactionId);
   assert.equal(detailCalls.length,1);
   const call=detailCalls[0];
   assert.deepEqual([call.action,call.transactionId,call.transactionSource,call.from,call.to],['companySales','invoice:i2','Invoice','2026-10-01','2026-10-01']);
   assert.match(html,/Items sold/);
   assert.match(html,/YOLA Nature 250g/);
   assert.match(html,/YOLA Fraise 330g/);
   const content=html.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
   for(const value of ['2 cups','3 bottles','60 FCFA','30 FCFA','Recorded discount 5 FCFA','Tax 11.5 FCFA','Tax 8.5 FCFA','126.5 FCFA','93.5 FCFA','220 FCFA']) {
    assert.ok(content.includes(value),value+' should be shown');
   }
   assert.doesNotMatch(html,/href="\/(?:accounting\/journals|sales\/invoices|field-review)\//);
   f.r.buttons.find(button=>button['aria-label']==='Back to report'||button.label==='Back to report').onClick();
   f.draw();
   const returned=f.r.tables.get('company-sales-transactions-total');
   assert.deepEqual(returned.data.map(row=>row.document_number),phone?['FS-1','INV-2']:['FS-1','INV-2','INV-3']);
   assert.deepEqual(f.r.period,{from:'2026-10-01',to:'2026-10-18'});
   clickReportedSale(f,'FS-1');
   const historical=await f.ready();
   assert.match(historical,/Saved product lines are unavailable for this document/);
   assert.doesNotMatch(historical,/YOLA Nature 250g|YOLA Fraise 330g/);
   assert.match(historical,/110 FCFA/);
   assert.deepEqual(f.r.calls.filter(call=>call.transactionId).map(call=>call.transactionSource),['Invoice','Commercial supply']);
  } finally { f.close(); }
 }
});

test('opening a product contribution traces the entire sale, including its other products',async()=>{
 const f=setup();
 f.r.reportPage=true;
 f.r.initialReport='products';
 f.r.detail=saleItemsFixture();
 const detail=f.r.detail['invoice:i2'];
 const invoiceLines=detail.items.map(item=>({
  ...item,invoice_id:'i2',product_id:item.id,discount_amount:item.discount,tax_amount:item.tax,
 }));
 f.r.response.product_report=buildProductSalesReport({
  rows:[detail.transaction],invoices:[{id:'i2',price_includes_vat:false}],invoiceLines,
 });
 try {
  await f.ready();
  const ranking=f.r.tables.get('company-sales-product-ranking');
  ranking.onRowClick(ranking.data.find(product=>product.product_name==='YOLA Nature 250g'));
  f.draw();
  const contributions=f.r.tables.get('company-sales-transactions-total-product');
  const [nature]=contributions.data;
  assert.equal(nature.total,126.5);
  contributions.onRowClick(nature);
  const html=await f.ready();
  assert.equal(f.r.calls.at(-1).transactionId,'invoice:i2');
  assert.match(html,/YOLA Fraise 330g/);
  assert.match(html,/220 FCFA/);
 } finally { f.close(); }
});

test('an older unpaid invoice opens its original sale date and separates the full sale from the amount due',async()=>{
 const f=setup();
 f.r.reportPage=true;
 const balance=f.r.response.overview.pending[0];
 let togglePending;
 const capture=f.r.capture.bind(f.r);
 f.r.capture=(tag,props,children)=>{
  if(tag==='details'&&children[0]?.props?.children==='Pending customer invoices & supplies')togglePending=props.onToggle;
  capture(tag,props,children);
 };
 const supply={id:'field:prior',field_sale_id:'prior',invoice_id:'linked',source:'Supply invoice',document_number:'INV-PRIOR',date:'2025-03-02',balance:50};
 f.r.response.overview.pending=[balance,supply];
 f.r.response.overview.pending_amount=balance.balance+supply.balance;
 f.r.detail={'invoice:old':{
  transaction:{...balance,id:'invoice:old',subtotal:960,tax:0,total:960},
  items:[{id:'l',product_name:'YOLA Nature 500g',quantity:4,unit:'cups',unit_price:240,subtotal:960,tax:0,total:960,discount:0}],
 }};
 try {
  await f.ready();
  f.r.buttons.find(button=>button['aria-label']==='View details: Customer balances').onClick();
  f.draw();
  const balances=f.r.tables.get('company-sales-transactions-balance');
  balances.onRowClick(balances.data[0]);
  const detail=await f.ready();
  const request=f.r.calls.at(-1);
  assert.deepEqual([request.transactionId,request.from,request.to],['invoice:old',balance.date,balance.date]);
  assert.match(detail,/YOLA Nature 500g/);
  assert.match(detail,/960 FCFA/);
  assert.doesNotMatch(detail,/600 FCFA/);
  f.r.buttons.find(button=>button['aria-label']==='Back to report').onClick();
  assert.match(f.draw(),/600 FCFA/);
  f.r.buttons.find(button=>button['aria-label']==='Back to report').onClick();
  f.draw();
  togglePending({currentTarget:{open:true}});
  f.draw();
  const viewSupply=f.r.buttons.find(button=>button['aria-label']==='View sale: INV-PRIOR');
  assert.ok(viewSupply,'an expanded pending supply provides a sale action');
  viewSupply.onClick({stopPropagation(){}});
  const failed=await f.ready();
  assert.match(failed,/Unknown transaction/);
  const requestForSupply=f.r.calls.at(-1);
  assert.deepEqual([requestForSupply.transactionId,requestForSupply.transactionSource,requestForSupply.from,requestForSupply.to],['field:prior','Commercial supply',supply.date,supply.date]);
  f.r.detail['field:prior']={
   transaction:{...supply,subtotal:780,tax:0,total:780},
   items:[],recordedItems:[{id:'historic',product_name:'Historic cups',quantity:3,unit:'cups',unit_price:null,total:5555}],
   issues:[{blocking:true,reason:'Saved product lines do not reconcile to the document revenue and tax.'}],
  };
  f.r.buttons.find(button=>button.label==='Retry').onClick();
  const retried=await f.ready();
  assert.match(retried,/Historic cups/);
  assert.match(retried,/Saved items for review/);
  assert.match(retried,/do not reconcile/);
  assert.match(retried,/780 FCFA/);
  assert.doesNotMatch(retried,/5,555 FCFA|Unknown transaction/);
 } finally { f.close(); }
});

test('selected period headline figures precede report navigation and all-date balances on both layouts',async()=>{
 for(const phone of [true,false]){
  const f=setup(phone);
  f.r.reportPage=true;
  try{
   const html=await f.ready();
   const headline=html.match(/<section aria-label="Sales summary"[\s\S]*?<\/section>/)?.[0];
   assert.ok(headline);
   assert.match(headline,/datetime="2026-10-01"/i);
   assert.match(headline,/datetime="2026-10-18"/i);
   for(const value of ['350 FCFA','380 FCFA','260 FCFA','120 FCFA'])assert.ok(headline.includes(value),value);
   assert.doesNotMatch(headline,/600 FCFA/);
   assert.ok(html.indexOf(headline)<html.indexOf('aria-label="Sales report"'));
   assert.match(html,/Current unpaid balances · all dates/);
   assert.ok(!f.r.tables.has('legacy'),'pending list stays unmounted until opened');
   f.r.buttons.find(b=>b['aria-label']==='View details: Revenue excluding tax').onClick();
   assert.match(f.draw(),/350 FCFA/);
   f.r.buttons.find(b=>b['aria-label']==='Back to report').onClick();
   f.draw();
   if(phone)f.r.controls.find(control=>control['aria-label']==='Sales report').onChange({target:{value:'customers'}});
   else f.r.buttons.find(b=>b.label==='By customer').onClick();
   f.draw();
   assert.ok(f.r.tables.has('company-sales-group-customers'));
   assert.equal(f.r.calls.length,1,'swapping to customer grouping reuses the verified report');
  }finally{f.close();}
 }
});
test('Sales opens its report in one click using the active register period on either layout',async()=>{
 for(const phone of [true,false]){
  const f=setup(phone);
  try{
   const html=await f.ready();
   assert.ok(html.indexOf('Sales reports')<html.indexOf('Sales tools')||!html.includes('Sales tools'));
   f.r.buttons.find(b=>b.label==='Sales reports').onClick();
   assert.deepEqual(f.r.reportPeriod,f.r.period);
  }finally{f.close();}
 }
});

test('existing customer/day/salesperson report totals open matching transactions and export the same journals and amount',async()=>{
 const f=setup();try{await f.ready();assert.equal(f.r.calls[0].includeReport,true);assert.equal(f.r.calls[0].includeProducts,undefined);f.r.buttons.find(button=>button.label==='By customer').onClick();f.draw();const table=f.r.tables.get('company-sales-group-customers');assert.equal(table.data.length,2);table.onRowClick(table.data.find(group=>group.id==='a'));let html=f.draw();assert.match(html,/330 FCFA/);assert.match(html,/accounting\/journals\/j1/);assert.match(html,/accounting\/journals\/j2/);assert.doesNotMatch(html,/accounting\/journals\/j3/);const exported=f.r.exports.at(-1).getReport();assert.equal(exported.sections[1].rows[0][1],330);assert.ok(exported.sections[0].rows.flat().includes('JV-1'));assert.equal(exported.sections[0].rows.flat().includes('JV-3'),false);f.r.buttons.find(button=>button['aria-label']==='Back to report').onClick();f.draw();f.r.buttons.find(button=>button.label==='By day').onClick();f.draw();const daily=f.r.tables.get('company-sales-group-daily');daily.onRowClick(daily.data.find(group=>group.id==='2026-10-02'));assert.match(f.draw(),/50 FCFA/);
 }finally{f.close();}
});
test('summary cash/current-balance totals drill their actual bases without adding product line joins',async()=>{
 const f=setup();try{await f.ready();f.r.buttons.find(button=>button['aria-label']==='View details: Cash at sale').onClick();assert.match(f.draw(),/260 FCFA/);assert.equal(f.r.exports.at(-1).getReport().sections[1].rows[0][1],260);f.r.buttons.find(button=>button['aria-label']==='Back to report').onClick();f.draw();f.r.buttons.find(button=>button['aria-label']==='View details: Customer balances').onClick();const html=f.draw();assert.match(html,/Current unpaid balances · all dates/);assert.match(html,/JV-OLD/);assert.equal(f.r.exports.at(-1).getReport().sections[1].rows[0][1],600);assert.equal(f.r.calls.some(call=>call.includeProducts),false);
 }finally{f.close();}
});
test('mobile product demand shows immediate net quantity/revenue, ranks units separately and drills exact lines/journals',async()=>{
 const f=setup(true);try{await f.ready();f.r.buttons.find(button=>button.label==='Products and demand').onClick();let html=await f.ready();assert.equal(f.r.calls.at(-1).includeProducts,true);assert.match(html,/Ranked by net quantity within each saved unit/);const card=html.match(/<article[^>]*>[\s\S]*?<\/article>/)?.[0];assert.ok(card);assert.match(card.split('<details')[0],/Net sold quantity/);assert.match(card.split('<details')[0],/Revenue excluding tax/);assert.match(card.split('<details')[0],/6 ea/);assert.match(html,/1 kg/);assert.doesNotMatch(html,/7 (?:units|ea|kg)/);const ranking=f.r.tables.get('company-sales-product-ranking');ranking.onRowClick(ranking.data.find(row=>row.product_id==='p'));html=f.draw();assert.match(html,/330 FCFA/);assert.match(html,/accounting\/journals\/j1/);assert.match(html,/accounting\/journals\/j2/);assert.doesNotMatch(html,/accounting\/journals\/j3/);assert.equal(f.r.exports.at(-1).getReport().sections[1].rows[0][1],330);f.r.buttons.find(button=>button['aria-label']==='Back to sales').onClick();await f.ready();assert.equal(f.r.calls.at(-1).includeProducts,undefined);
 }finally{f.close();}
});

test('mobile total sales shows the selected-period revenue and opens its matching transactions',async()=>{
 const f=setup(true);
 try{
  let html=await f.ready();
  const totalCard=()=>f.r.buttons.find(button=>button['aria-label']==='View details: Total sales');
  const totalMarkup=()=>html.match(/<button[^>]*aria-label="View details: Total sales"[\s\S]*?<\/button>/)?.[0]||'';
  assert.ok(totalCard());
  assert.match(totalMarkup(),/380 FCFA/);
  assert.doesNotMatch(totalMarkup(),/260 FCFA|600 FCFA/);
  assert.match(totalMarkup(),/Selected dates · including tax/);
  assert.match(html,/Cash at sale/);
  assert.match(html,/Customer balances/);
  totalCard().onClick();
  html=f.draw();
  assert.match(html,/JV-1/);
  assert.match(html,/JV-2/);
  assert.match(html,/JV-3/);
  assert.equal(f.r.exports.at(-1).getReport().sections[1].rows[0][1],380);
  f.r.buttons.find(button=>button['aria-label']==='Back to sales').onClick();
  await f.ready();
  f.r.response={...f.r.response,rows:[rows[2]],totals:{count:1,net:50,tax:0,sales:50}};
  f.r.buttons.find(button=>button.label==='Today').onClick();
  html=await f.ready();
  assert.equal(f.r.calls.at(-1).from,f.r.calls.at(-1).to);
  assert.match(totalMarkup(),/50 FCFA/);
  assert.doesNotMatch(totalMarkup(),/380 FCFA/);
 }finally{f.close();}
});

test('Sales Reports shows the statement period controls on desktop and phone and exports the selected year',async()=>{
 for(const phone of [false,true]){
  const f=setup(phone);
  f.r.reportPage=true;
  f.r.initialPeriod={from:'2025-11-01',to:'2025-11-30'};
  try{
   const first=await f.ready();
   assert.match(first,/Reporting period/);
   assert.equal(f.r.calls[0].from,'2025-11-01');
   assert.ok(!first.includes('data-sleek-sales-register'));
   f.r.buttons.find(button=>button.label==='Year').onClick();
   await f.ready();
   const year=f.r.controls.find(control=>control['aria-label']==='Year');
   assert.ok(year);
   year.onChange({target:{value:'2024'}});
   await f.ready();
   const report=f.r.calls.at(-1);
   assert.deepEqual([report.from,report.to],['2024-01-01','2024-12-31']);
   assert.equal(report.includeDetails,undefined);
   assert.deepEqual(f.r.exports[0].getReport().metadata.slice(0,2),[['From','2024-01-01'],['To','2024-12-31']]);
  }finally{f.close();}
 }
});
