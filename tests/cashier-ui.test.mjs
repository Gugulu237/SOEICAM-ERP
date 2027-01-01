import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { hookRuntime } from './helpers/commercial-ui.mjs';
import { fixture, date, user } from './helpers/cashier.mjs';
import { cashierAction } from '../src/server/domain/cashier-workspace.js';
import { guardMutation } from '../src/server/access.js';
const require = createRequire(import.meta.url);
async function ui() {
  const output = await build({ stdin: { contents: `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import Workspace,{CashActionDialog} from './src/components/cashier/CashierWorkspace.jsx'; import SavingsDialog from './src/components/cashier/SavingsDialog.jsx'; export const render=(props,form=false)=>renderToStaticMarkup(React.createElement(form==='savings'?SavingsDialog:form?CashActionDialog:Workspace,props));`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, platform: 'node', format: 'cjs', write: false,
    plugins: [{ name: 'cashier-ui', setup(b) {
      b.onResolve({ filter: /^react$/ }, args => /(?:CashierWorkspace|CashHandoverPanel|CashDepositorPicker|CashierActivityHistory|SavingsDialog)\.jsx$/.test(args.importer) ? { path: args.importer.endsWith('SavingsDialog.jsx')?'savings':args.importer.endsWith('CashierActivityHistory.jsx')?'activity':args.importer.endsWith('CashHandoverPanel.jsx')?'panel':args.importer.endsWith('CashDepositorPicker.jsx')?'picker':'workspace', namespace: 'fixture' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, ({path}) => ({ contents: `import React from ${JSON.stringify(require.resolve('react'))};
        const key=()=>['panel','picker','activity','savings'].includes(${JSON.stringify(path)})?${JSON.stringify(path)}:/(?:CashEntryDialog|ConfirmedReceiptDialog)/.test(new Error().stack)?'cashform':'workspace';
        export default {...React,createElement:(tag,props,...children)=>{globalThis.__cashierUI.capture(tag,props,children);return React.createElement(tag,props,...children);}};
        export const useState=v=>globalThis.__cashierUI.state(key(),v); export const useEffect=(fn,deps)=>globalThis.__cashierUI.effect(key(),fn,deps); export const useRef=v=>globalThis.__cashierUI.ref(key(),v);`, resolveDir: process.cwd() }));
      b.onResolve({filter:/^@\/components\/accounting\/AccountingPeriodPicker$/},args=>args.importer.endsWith('CashierActivityHistory.jsx')?{path:'activity-period',namespace:'leaf'}:undefined);
      const mocks = {
        '@/hooks/useCurrentUser':"export const useCurrentUser=()=>({user:{id:'cashier-login'},employee:{id:'cashier'},principalRole:'cashier'});",
        'activity-period':"export default function Picker(props){globalThis.__cashierUI.historyPeriod=props;return null;}",
        '@/hooks/usePhoneLayout': `export const usePhoneLayout=()=>Boolean(globalThis.__cashierUI.phone);`,
        '@/api/erpClient': `export const invalidateERPReads=()=>{};export const erp={functions:{invoke:(...args)=>globalThis.__cashierUI.invoke(...args)},integrations:{Core:{UploadPrivateFile:input=>globalThis.__cashierUI.upload(input)}}};`,
        '@/lib/router': `import React from 'react'; export const Link=({children,to,...props})=>React.createElement('a',{href:to,...props},children); export const useNavigate=()=>path=>globalThis.__cashierUI.navigation.push(path);export const useSearchParams=()=>[new URLSearchParams(globalThis.__cashierUI.query || ''),value=>{const r=globalThis.__cashierUI;r.query=(typeof value==='function'?value(new URLSearchParams(r.query || '')):value).toString();}];`,
        '@/components/ui/use-toast': `export const useToast=()=>({toast:value=>globalThis.__cashierUI.notifications.push(value)});`,
        '@/components/ui/button': `import React from 'react';export function Button({children,...props}){globalThis.__cashierUI.capture('button',props,children);return React.createElement('button',props,children);}`,
        '@/components/ui/input': `import React from 'react';export function Input(props){globalThis.__cashierUI.inputs.push(props);return React.createElement('input',props);}`,
        '@/components/ui/dialog': `import React from 'react';export const Dialog=({children})=>React.createElement('div',null,children);export const DialogContent=Dialog,DialogHeader=Dialog,DialogTitle=Dialog,DialogFooter=Dialog,DialogDescription=Dialog;`,
      };
      b.onResolve({ filter: /^@\// }, args => Object.hasOwn(mocks,args.path) ? { path: args.path, namespace: 'leaf' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'leaf' }, args => ({ contents: mocks[args.path], resolveDir: process.cwd() }));
    } }] });
  const module = { exports: {} }; new Function('require','module','exports',output.outputFiles[0].text)(require,module,module.exports);
  return module.exports.render;
}
function runtime() {
  const r = hookRuntime(), capture = r.capture.bind(r), before = r.beforeRender.bind(r);
  r.inputs = []; r.selects = [];
  r.capture = (tag, props, children) => { capture(tag,props,children); if(tag==='form') r.submit=props.onSubmit; if(tag==='select') r.selects.push(props); };
  r.beforeRender = () => { before(); r.inputs=[];r.selects=[]; };
  return r;
}

test('daily cash can be requested by the cashier and received without an agent submission', async () => {
  const render = await ui(), r = runtime(), { client, entities } = await fixture();
  r.query = 'section=handovers&commercial=daily-agent';
  await entities.CashCollection.create({ commercial_id: 'daily-agent', commercial_name: 'Daily Agent', collection_number: 'DAY-01', collection_date: date,
    amount_collected: 2500, received_amount: 0, outstanding_amount: 2500, method: 'cash', status: 'held_by_commercial' });
  const calls = [];
  r.invoke = async (name, body) => { calls.push(body); return { data: await cashierAction(client, user, body) }; };
  globalThis.__cashierUI = r;
  const draw = () => { r.beforeRender(); return render({}); };
  try {
    draw(); await r.flush(); let html = draw();
    assert.match(html, /Daily Commercial cash/);
    await r.buttons.find(b => b.label === 'Request handover').onClick();
    draw(); await r.flush(); html = draw();
    assert.match(html, /Requested by cashier/);
    assert.equal((await entities.TreasuryTransaction.list()).length, 0);
    await r.buttons.find(b => b.label === 'Receive daily cash').onClick();
    draw();
    assert.equal(r.inputs.find(i => i.type === 'number').value, 2500);
    r.selects.find(s => s.value === '').onChange({ target: { value: 'till' } });
    draw(); await r.submit({ preventDefault() {} });
    draw(); await r.flush(); html = draw();
    assert.match(html, /Settled/);
    assert.equal((await entities.TreasuryAccount.get('till')).balance, 102500);
    assert.equal(calls.filter(c => c.action === 'cashierRequestHandover').length, 1);
  } finally { r.cleanup(); delete globalThis.__cashierUI; }
});

test('Cashier has two main actions and opens a depositor menu without navigating or creating a sale',async()=>{
 const render=await ui(),r=runtime(),{client,entities}=await fixture();
 await entities.Invoice.create({invoice_number:'INV-01',customer_id:'customer-a',customer_name:'Customer A',payment_type:'credit',balance:1000,status:'posted',invoice_date:date});
 r.invoke=async(name,body)=>({data:await cashierAction(client,user,body)});globalThis.__cashierUI=r;
 const draw=()=>{r.beforeRender();return render({});};
 try{
  draw();await r.flush();const html=draw();assert.match(html,/Receive payments/);assert.doesNotMatch(html,/Daily Commercial cash|Customer ledger balances|HOV-01/);
  assert.ok(r.buttons.find(b=>b.label==='Receive cash'));assert.ok(r.buttons.find(b=>b.label==='Petty cash'));
  assert.deepEqual(r.buttons.filter(b=>b['aria-label']?.startsWith('Open ')).map(b=>b['aria-label']),['Open Receive payments','Open Petty cash','Open Daily savings','Open Approved payments','Open Customer invoices','Open Cheques & signatures']);assert.match(html,/Cash received|Petty cash available/);assert.doesNotMatch(html,/Recent cash receipts|Petty cash budget/);
  r.buttons.find(b=>b.label==='Receive cash').onClick();assert.match(draw(),/Who is depositing the cash/);assert.match(draw(),/INV-01/);
  r.buttons.find(b=>b['aria-label']==='Receive cash from Agent A').onClick();draw();assert.equal(r.inputs.find(i=>i.type==='number').value,1000);
  assert.equal((await entities.TreasuryTransaction.list()).length,0);assert.deepEqual(r.navigation,[]);
  const source=await cashierAction(client,user,{action:'cashierWorkspace',date});
  r.beforeRender();render({data:{...source,isExample:true},preview:true});assert.equal(r.buttons.find(b=>b.label==='Petty cash').disabled,true);
 }finally{r.cleanup();delete globalThis.__cashierUI;}
});

test('Receive cash prepares and receives a daily collection only when the cashier confirms the amount',async()=>{
 const render=await ui(),r=runtime(),{client,entities}=await fixture(),calls=[];
 await entities.CashCollection.create({commercial_id:'daily-agent',commercial_name:'Daily Agent',collection_number:'DAY-02',customer_name:'Customer A',collection_date:date,amount_collected:2500,received_amount:0,outstanding_amount:2500,method:'cash',status:'held_by_commercial'});
 r.invoke=async(name,body)=>{calls.push(body);return {data:await cashierAction(client,user,body)};};globalThis.__cashierUI=r;
 const draw=()=>{r.beforeRender();return render({});};
 try{
  draw();await r.flush();draw();r.buttons.find(b=>b.label==='Receive cash').onClick();draw();r.buttons.find(b=>b['aria-label']==='Receive cash from Daily Agent').onClick();draw();
  assert.equal((await entities.CashHandover.list()).length,1);assert.equal(r.inputs.find(i=>i.type==='number').value,2500);
  r.selects.find(s=>s.value==='').onChange({target:{value:'till'}});draw();await r.submit({preventDefault(){}});draw();await r.flush();draw();
  assert.equal(calls.filter(b=>b.action==='cashierReceiveDailyCash').length,1);assert.equal(calls.some(b=>b.action==='cashierRequestHandover'),false);
  assert.equal((await entities.TreasuryAccount.get('till')).balance,102500);assert.equal((await entities.FieldSale.list()).length,0);assert.equal((await entities.Invoice.list()).length,0);
 }finally{r.cleanup();delete globalThis.__cashierUI;}
});

test('the real transfer form retains a failed draft and request key, then saves through the checked handler', async () => {
  const render=await ui(),r=runtime(),{client,entities}=await fixture(),source=await cashierAction(client,user,{action:'cashierWorkspace',date});
  const calls=[];let done=0,fail=true;
  r.invoke=async(name,body)=>{calls.push(body);if(fail)throw Error('Connection interrupted');return {data:await cashierAction(client,user,body)};};
  globalThis.__cashierUI=r;
  const props={kind:'transfer',requestKey:'retained-key',source,onClose:()=>{},onDone:()=>done++};
  const draw=()=>{r.beforeRender();return render(props,true);};
  try {
    draw();r.selects[0].onChange({target:{value:'till'}});r.selects[1].onChange({target:{value:'float'}});
    r.inputs.find(i=>i.type==='number').onChange({target:{value:'2500'}});
    r.inputs.find(i=>i.value===''&&!i.type).onChange({target:{value:'Cash float replenishment'}});
    draw();r.inputs.find(i=>i['aria-label']==='Receipt / transaction reference').onChange({target:{value:'DEP-01'}});
    draw();await r.submit({preventDefault(){}});assert.match(draw(),/Connection interrupted/);assert.equal(done,0);
    assert.equal(r.inputs.find(i=>i.type==='number').value,'2500');
    fail=false;await r.submit({preventDefault(){}});assert.equal(done,1);
    assert.equal(calls.length,2);assert.equal(calls[0].requestKey,calls[1].requestKey);
    assert.equal((await entities.TreasuryAccount.get('till')).balance,97500);
    assert.equal((await entities.TreasuryAccount.get('float')).balance,102500);
  } finally {r.cleanup();delete globalThis.__cashierUI;}
});

test('savings uploads private proof once and retries the original transfer after reopening the cashier form',async()=>{
 const render=await ui(),calls=[],uploads=[],posted=[];
 const values=new Map(),storage=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:key=>values.get(key)||null,setItem:(key,v)=>values.set(key,v),removeItem:key=>values.delete(key)}});
 let r;
 const start=()=>{
   r=runtime();globalThis.__cashierUI=r;
   r.upload=async input=>{uploads.push(input);return {file_uri:'private/test-receipt'};};
   r.invoke=async(name,body)=>{calls.push(body);if(calls.length===1)throw Error('Lost response');return {data:{transaction:{journal_number:'JV-TEST'}}};};
 };
 const accounts=[{id:'cash',name:'Till',account_type:'cash'},{id:'bank',name:'Bank',account_type:'bank'}];
 const draw=(kind,key)=>{r.beforeRender();return render({kind,accounts,activityDate:date,requestKey:key,onClose:()=>{},onDone:value=>posted.push(value)},'savings');};
 try{
   start();draw('savings','first-request-key');
   assert.deepEqual(r.selects.map(control=>control.value),['cash','bank']);
   r.inputs.find(control=>control.type==='number').onChange({target:{value:'16000'}});
   draw('savings','first-request-key');assert.equal(r.buttons.find(b=>b.label==='Record transfer').disabled,true);
   r.controls.find(control=>control.type==='file').onChange({target:{files:[{name:'deposit.pdf',type:'application/pdf',size:2500}]}});
   draw('savings','first-request-key');await r.submit({preventDefault(){}});
   assert.match(draw('savings','first-request-key'),/awaiting confirmation/);
   assert.equal(uploads[0].purpose,'treasury_receipt');
   assert.equal(calls[0].action,'cashierSavings');assert.equal(calls[0].receiptFileUri,'private/test-receipt');
   assert.equal(calls[0].accountId,'cash');assert.equal(calls[0].toAccountId,'bank');assert.equal(calls[0].amount,16000);
   r.cleanup();start();
   assert.match(draw('capital','new-key-after-reopen'),/Retry saved transaction/);
   await r.submit({preventDefault(){}});
   assert.deepEqual(calls[1],calls[0]);assert.equal(uploads.length,1);assert.equal(posted[0].journal_number,'JV-TEST');assert.equal(values.size,0);
   r.cleanup();start();draw('capital','new-capital-key');
   assert.equal(r.selects.length,1);
   r.inputs.find(control=>control.type==='number').onChange({target:{value:'20000'}});
   r.controls.find(control=>control.type==='file').onChange({target:{files:[{name:'capital.jpg',type:'image/jpeg',size:100}]}});
   draw('capital','new-capital-key');await r.submit({preventDefault(){}});
   assert.equal(calls[2].kind,'capital');assert.equal(calls[2].toAccountId,'bank');assert.equal(Object.hasOwn(calls[2],'accountId'),false);
 }finally{
   r?.cleanup();delete globalThis.__cashierUI;
   if(storage)Object.defineProperty(globalThis,'sessionStorage',storage);else delete globalThis.sessionStorage;
 }
});

test('the cashier customer invoice receipt can post to a bank account without showing treasury balances', async () => {
  const render=await ui(),r=runtime(),calls=[],outcomes=[];
  r.invoke=async(name,body)=>{
    calls.push({name,...body});
    if(body.action==='depositOptions')return {data:{cashAccounts:[{id:'till',name:'Main Cash'},{id:'bank',name:'Operating Bank'}],defaultCashAccountId:'till'}};
    return {data:{payment:{id:'receipt',status:'posted',treasury_account_name:'Operating Bank'}}};
  };
  globalThis.__cashierUI=r;
  const source={accounts:[{id:'till',name:'Main Cash',balance:100000,gl_account_id:'gl-till'}]};
  const document={id:'invoice',invoice_number:'INV-01',customer_id:'customer',available_amount:500};
  const props={kind:'receipt',document,requestKey:'checked-receipt',source,onClose:()=>{},onDone:outcome=>outcomes.push(outcome)};
  const draw=()=>{r.beforeRender();return render(props,true);};
  try {
    draw();await r.flush();const html=draw();assert.match(html,/Operating Bank/);assert.doesNotMatch(html,/Current recorded balance|approval/);
    assert.equal(r.selects[0].value,'till');r.selects[0].onChange({target:{value:'bank'}});
    r.inputs.find(i=>i['aria-label']==='Receipt / transaction reference').onChange({target:{value:'BANK-REF'}});
    draw();await r.submit({preventDefault(){}});
    assert.deepEqual(calls.map(c=>c.action),['depositOptions','confirm']);
    assert.equal(calls[1].treasuryAccountId,'bank');assert.deepEqual(calls[1].allocations,[{invoice_id:'invoice',amount:500}]);
    assert.equal(outcomes[0].payment.status,'posted');
  } finally {r.cleanup();delete globalThis.__cashierUI;}
});

test('the deposit picker opens staff-held and confirmed payments with their saved details', async () => {
  const render=await ui(),r=runtime(),{client,entities}=await fixture(),calls=[];
  await entities.Payment.create({payment_type:'customer_payment',status:'awaiting_cashier',receipt_channel:'staff_collection',payment_number:'RCP-HELD',collector_name:'Collector',party_name:'Customer A',collection_date:date,amount:600});
  const confirmed=await entities.Payment.create({payment_type:'customer_payment',status:'pending_approval',payment_number:'RCP-CONFIRMED',party_id:'customer-b',party_name:'Customer B',payment_date:date,amount:400,treasury_account_id:'till',treasury_account_name:'Till',cashier_confirmed_by:user.id,invoice_numbers:'INV-OLD',receipt_allocations:[{invoice_id:'old',amount:400}]});
  r.invoke=async(name,body)=>{
    calls.push({name,...body});
    if(name==='fieldOps')return {data:await cashierAction(client,user,body)};
    if(body.action==='depositOptions')return {data:{cashAccounts:[{id:'till',name:'Till',account_type:'cash'}],defaultCashAccountId:'till'}};
    return {data:{payment:{id:confirmed.id,status:'posted',treasury_account_name:'Till'}}};
  };
  globalThis.__cashierUI=r;
  const draw=()=>{r.beforeRender();return render({});};
  try {
    draw();await r.flush();draw();
    r.buttons.find(b=>b.label==='Receive cash').onClick();
    const picker=draw();
    assert.match(picker,/Staff customer collections/);assert.match(picker,/Payments ready to post/);
    r.buttons.find(b=>b['aria-label']==='Receive cash from Collector').onClick();
    draw();await r.flush();let html=draw();
    assert.match(html,/RCP-HELD/);assert.doesNotMatch(html,/Receipt \/ transaction reference/);
    assert.equal(r.selects[0].value,'till');
    await r.submit({preventDefault(){}});
    assert.deepEqual(calls.filter(c=>c.action==='confirmCollection').map(c=>[c.amount,c.treasuryAccountId,Object.hasOwn(c,'reference')]),[[600,'till',false]]);
    draw();await r.flush();draw();
    r.buttons.find(b=>b.label==='Receive cash').onClick();draw();
    r.buttons.find(b=>b['aria-label']==='Post payment from Customer B').onClick();
    html=draw();assert.match(html,/RCP-CONFIRMED/);assert.match(html,/INV-OLD/);assert.match(html,/Till/);
    assert.doesNotMatch(html,/Receipt \/ transaction reference/);assert.equal(r.selects.length,0);
    await r.submit({preventDefault(){}});
    assert.deepEqual(calls.find(c=>c.action==='postConfirmed'),{name:'customerReceipts',action:'postConfirmed',paymentId:confirmed.id});
    assert.equal(r.notifications.at(-1).title,'Payment posted directly to treasury');
  } finally {r.cleanup();delete globalThis.__cashierUI;}
});

test('a recorded cash sale deposit submits its invoice and amount without a second reference', async () => {
  const render=await ui(),r=runtime(),calls=[];
  r.invoke=async(name,body)=>{
    calls.push(body);
    return {data:body.action==='depositOptions'?{cashAccounts:[{id:'till',name:'Till',account_type:'cash'}],defaultCashAccountId:'till'}:{payment:{status:'posted'}}};
  };
  globalThis.__cashierUI=r;
  const props={kind:'receipt',document:{id:'old-cash',invoice_number:'INV-CASH',customer_id:'customer',payment_type:'cash',available_amount:450},requestKey:'legacy-cash-form',source:{},onClose:()=>{},onDone:()=>{}};
  const draw=()=>{r.beforeRender();return render(props,true);};
  try {
    draw();await r.flush();
    assert.doesNotMatch(draw(),/Receipt \/ transaction reference/);
    await r.submit({preventDefault(){}});
    const saved=calls.find(c=>c.action==='confirm');
    assert.equal(Object.hasOwn(saved,'reference'),false);
    assert.deepEqual(saved.allocations,[{invoice_id:'old-cash',amount:450}]);
  } finally {r.cleanup();delete globalThis.__cashierUI;}
});

test('Cashier cannot edit approved amounts or approve their own expense via generic table writes',()=>{
  const context={user,employee:{id:'cashier',role:'cashier',status:'active'}};
  const pending={status:'pending_approval',requester_id:'cashier',amount:5000},expense={status:'approved',requester_id:'cashier',amount:5000},payment={status:'approved',amount:5000};
  const before=structuredClone([pending,expense,payment]);
  assert.throws(()=>guardMutation(context,'ExpenseRequest','update',{status:'approved'},pending),{status:403});
  assert.throws(()=>guardMutation(context,'ExpenseRequest','update',{amount:999999},expense),{status:403});
  assert.throws(()=>guardMutation(context,'Payment','update',{amount:999999},payment),{status:403});
  assert.deepEqual([pending,expense,payment],before);
  assert.doesNotThrow(()=>guardMutation(context,'ExpenseRequest','update',{receipt_url:'private/receipt'},{status:'paid'}));
});

test('Cashier handover history loads only when opened and retains the selected Commercial without exposing receipt actions on completed records',async()=>{
  const render=await ui(),r=runtime(),{client}=await fixture(),calls=[];r.query='section=handovers&commercial=agent-a';
  r.invoke=async(name,body)=>{calls.push(body);if(body.action==='cashierHandoverHistory')return {data:{records:[{id:'closed',handover_number:'HOV-CLOSED',commercial_id:'agent-a',commercial_name:'Agent A',handover_date:date,received_date:date,status:'received',received_amount:1000,acknowledgement_reference:'ACK-CLOSED',treasury_account_name:'Till',cashier_name:'Cashier'}],next_cursor:null}};return {data:await cashierAction(client,user,body)};};globalThis.__cashierUI=r;
  const draw=()=>{r.beforeRender();return render({});};
  try{draw();await r.flush();draw();assert.equal(calls.some(c=>c.action==='cashierHandoverHistory'),false);r.buttons.find(b=>b.label==='Received history').onClick();draw();await r.flush();const html=draw();assert.match(html,/HOV-CLOSED/);assert.match(html,/ACK-CLOSED/);assert.match(html,/Till/);assert.equal(r.buttons.filter(b=>b.label==='Receive cash').length,1);const request=calls.find(c=>c.action==='cashierHandoverHistory');assert.equal(request.commercialId,'agent-a');assert.equal(new URLSearchParams(r.query).get('section'),'handovers');assert.equal(new URLSearchParams(r.query).get('handover_view'),'history');}finally{r.cleanup();delete globalThis.__cashierUI;}
});

test('receiving a handover inside Cashier retains failed input and posts its exact cash amount once on retry',async()=>{
  const render=await ui(),r=runtime(),{client,entities}=await fixture(),source=await cashierAction(client,user,{action:'cashierWorkspace',date}),requests=[];let fail=true,done=0;
  r.invoke=async(name,body)=>{requests.push(body);if(fail)throw Error('Cash receipt connection interrupted');return {data:await cashierAction(client,user,body)};};globalThis.__cashierUI=r;
  const props={kind:'handover',document:source.handovers[0],requestKey:'cashier-handover-retained',source,onClose:()=>{},onDone:()=>done++},draw=()=>{r.beforeRender();return render(props,true);};
  try{draw();r.selects[0].onChange({target:{value:'till'}});r.inputs.find(i=>i.type==='number').onChange({target:{value:'600'}});draw();r.inputs.find(i=>i.placeholder==='Required if the cash received is short').onChange({target:{value:'Agent still holds 400 XAF'}});draw();await r.submit({preventDefault(){}});assert.match(draw(),/Cash receipt connection interrupted/);assert.equal(done,0);assert.equal(r.inputs.find(i=>i.type==='number').value,'600');fail=false;await r.submit({preventDefault(){}});assert.equal(done,1);assert.equal(requests[0].requestKey,requests[1].requestKey);assert.equal(requests[1].handoverId,'handover');assert.equal(requests[1].receivedAmount,600);assert.equal((await entities.TreasuryAccount.get('till')).balance,100600);assert.equal((await entities.CashHandover.get('handover')).status,'partially_received');assert.equal((await entities.FieldSale.list()).length,0);assert.equal((await entities.Invoice.list()).length,0);}finally{r.cleanup();delete globalThis.__cashierUI;}
});

test('Cashier tiles retain quick reports and receipt-history navigation follows the URL in both directions',async()=>{
 const render=await ui(),r=runtime(),{client}=await fixture(),calls=[];
 r.invoke=async(name,body)=>{calls.push(body);return {data:await cashierAction(client,user,body)};};globalThis.__cashierUI=r;
 const draw=()=>{r.beforeRender();return render({});};
 try{
  draw();await r.flush();let html=draw();assert.match(html,/Cash received|Petty cash available/);assert.doesNotMatch(html,/Recent cash receipts|Petty cash budget/);
  r.buttons.find(b=>b['aria-label']==='Open Petty cash').onClick();html=draw();assert.equal(new URLSearchParams(r.query).get('section'),'expenses');assert.match(html,/Petty cash budget/);
  r.query='';draw();r.buttons.find(b=>b['aria-label']==='Open Receive payments').onClick();draw();
  const paymentsQuery=r.query;r.buttons.find(b=>b.label==='Receipt history & reconciliation').onClick();const historyQuery=r.query;draw();
  assert.equal(new URLSearchParams(historyQuery).get('handover_view'),'history');
  r.query=paymentsQuery;draw();assert.ok(r.buttons.some(b=>b.label==='Receipt history & reconciliation'));
  r.query=historyQuery;draw();assert.ok(r.buttons.some(b=>b.label==='Hide receipt history'));
  r.query='';draw();r.buttons.find(b=>b['aria-label']==='Open Cheques & signatures').onClick();assert.equal(r.navigation.at(-1),'/cashier?view=cheques');
  assert.ok(calls.every(body=>!['cashierPettyExpense','cashierTransfer','cashierReceiveDailyCash','cashierReleasePayment'].includes(body.action)));
 }finally{r.cleanup();delete globalThis.__cashierUI;}
});


test('mobile Caisse embeds the same checked handover form with live variance, treasury choice and retained retry key',async()=>{
 const render=await ui(),r=runtime(),{client,entities}=await fixture(),source=await cashierAction(client,user,{action:'cashierWorkspace',date}),requests=[];let fail=true,done=0;
 r.invoke=async(name,body)=>{requests.push(body);if(fail)throw Error('Inline receipt interrupted');return {data:await cashierAction(client,user,body)};};globalThis.__cashierUI=r;
 const props={kind:'handover',document:source.handovers[0],source,embedded:true,onDone:()=>done++},draw=()=>{r.beforeRender();return render(props,true);};
 try{
  let html=draw();assert.match(html,/data-inline-cash-receipt/);assert.match(html,/Expected|Received|Variance/);assert.doesNotMatch(html,/Cash still due:|Cancel/);assert.equal((await entities.TreasuryTransaction.list()).length,0);
  assert.equal(r.buttons.find(b=>b.type==='submit').disabled,true);r.selects[0].onChange({target:{value:'till'}});r.inputs.find(i=>i.type==='number').onChange({target:{value:'600'}});html=draw();assert.match(html,/Confirm with variance/);assert.equal(r.inputs.find(i=>i.placeholder==='Required if the cash received is short').required,true);
  r.inputs.find(i=>i.placeholder==='Required if the cash received is short').onChange({target:{value:'Agent retains 400 XAF'}});draw();await r.submit({preventDefault(){}});html=draw();assert.match(html,/Inline receipt interrupted/);assert.equal(r.inputs.find(i=>i.type==='number').value,'600');assert.equal(done,0);
  fail=false;await r.submit({preventDefault(){}});assert.equal(done,1);assert.equal(requests[0].requestKey,requests[1].requestKey);assert.ok(requests[1].requestKey);assert.equal(requests[1].action,'confirmHandover');assert.equal(requests[1].receivedAmount,600);assert.equal(requests[1].treasuryAccountId,'till');assert.equal(requests[1].handoverId,'handover');assert.equal(requests[1].varianceReason,'Agent retains 400 XAF');assert.equal(requests[1].cashier_id,undefined);
  assert.equal((await entities.TreasuryAccount.get('till')).balance,100600);const handover=await entities.CashHandover.get('handover');assert.equal(handover.status,'partially_received');assert.equal(handover.cashier_id,'cashier');assert.equal((await entities.TreasuryTransaction.list()).length,1);assert.equal((await entities.FieldSale.list()).length,0);
 }finally{r.cleanup();delete globalThis.__cashierUI;}
});

test('the phone cash desk exposes inline handover confirmation and GM preview cannot submit it',async()=>{
 const render=await ui(),r=runtime(),{client,entities}=await fixture(),calls=[];r.phone=true;
 r.invoke=async(name,body)=>{calls.push(body);return {data:await cashierAction(client,user,body)};};globalThis.__cashierUI=r;
 const draw=props=>{r.beforeRender();return render(props||{});};
 try{
  draw();await r.flush();let html=draw();assert.match(html,/data-inline-cash-receipt/);assert.match(html,/Receive into account|Transaction date|Confirm receipt/);assert.ok(r.buttons.some(b=>b.label==='Receive cash'));assert.ok(r.buttons.some(b=>b.label==='Petty cash'));assert.equal(calls.some(body=>body.action==='confirmHandover'),false);
  const source=await cashierAction(client,user,{action:'cashierWorkspace',date});html=draw({data:source,preview:true});assert.match(html,/<fieldset disabled/);const before=calls.length;await r.submit({preventDefault(){}});assert.equal(calls.length,before);assert.equal((await entities.TreasuryTransaction.list()).length,0);
 }finally{r.cleanup();delete globalThis.__cashierUI;}
});

test('cash-account history can open a prior month without changing the cash desk day',async()=>{
 const render=await ui(),r=runtime(),{client,entities}=await fixture(),calls=[];
 await entities.TreasuryTransaction.create({treasury_account_id:'till',treasury_account_name:'Till',transaction_date:'2025-10-21',transaction_number:'OLD-TILL',transaction_type:'receipt',amount:100});
 r.query='section=accounts';
 r.invoke=async (name,body)=>{calls.push(body);return {data:await cashierAction(client,user,body)};};
 globalThis.__cashierUI=r;
 const draw=()=>{r.beforeRender();return render({});};
 try{
  draw();await r.flush();draw();await r.flush();assert.doesNotMatch(draw(),/OLD-TILL/);
  r.historyPeriod.onChange({from:'2025-10-01',to:'2025-10-31'});
  draw();await r.flush();assert.match(draw(),/OLD-TILL/);
  assert.equal(calls.filter(body=>body.action==='cashierWorkspace'&&!body.view).length,1);
  assert.deepEqual(calls.at(-1),{action:'cashierWorkspace',view:'activityHistory',register:'movements',from:'2025-10-01',to:'2025-10-31'});
 }finally{r.cleanup();delete globalThis.__cashierUI;}
});
