import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {documentBalanceRegister} from '../src/lib/party-statement-period.js';
import {documentRegisterSections} from '../src/lib/operational-workbooks.js';
import {managerSnapshot} from '../src/lib/staff-dashboard.js';

const day='2027-01-02';
const invoice=(id,balance,options={})=>({id,invoice_date:'2026-12-31',status:'posted',balance,due_date:'2027-01-01',...options});
const invoices=[
  invoice('credit','120.25'),invoice('due-today',80,{due_date:day}),invoice('field',35,{payment_type:'cash',field_sale_id:'field-sale'}),
  invoice('opening',50,{payment_type:'cash',opening_batch_id:'opening'}),invoice('old',10,{invoice_date:'2026-11-01'}),
  invoice('cash-at-sale',700,{payment_type:'cash'}),invoice('settled',900,{status:'paid'}),invoice('draft',500,{status:'draft'})
];

test('outstanding includes overdue once and reconciles to GM and exported balances',()=>{
  const current=documentBalanceRegister(invoices,'customer',{},day);
  const manager=managerSnapshot({date:day,receivables:invoices});
  assert.equal(current.outstandingAmount,295.25);
  assert.equal(current.overdueAmount,215.25);
  assert.equal(manager.receivables,current.outstandingAmount);
  assert.equal(manager.overdueAmount,current.overdueAmount);
  const dec=documentBalanceRegister(invoices,'customer',{from:'2026-12-01',to:'2026-12-31'},day);
  assert.deepEqual(dec.overdue.map(r=>r.id),['credit','field','opening']);
  const [summary]=documentRegisterSections(dec.all,'customer',day);
  assert.deepEqual(summary.rows.map(row=>row.slice(1)),[[4,285.25],[3,205.25]]);
});

test('payable filter and export keep due-today bills outstanding and omit settled, draft or cancelled debt',()=>{
  const bills=[['partial','partially_paid','50.50','2026-12-30'],['today','open',40,day],
    ['draft','draft',20,'2026-10-31'],['cancelled','cancelled',10,'2026-10-31'],['paid','paid',5,'2026-10-31']]
    .map(([id,status,balance,due_date])=>({id,status,balance,due_date,bill_date:'2026-12-31'}));
  const register=documentBalanceRegister(bills,'supplier',{},day);
  assert.deepEqual(register.open.map(row=>row.id),['partial','today']);
  assert.deepEqual(register.overdue.map(row=>row.id),['partial']);
  assert.deepEqual(documentRegisterSections(register.open,'supplier',day)[0].rows.map(r=>r.slice(1)),[[2,90.5],[1,50.5]]);
});

test('selecting a balance returns to its register and preserves document dates, aging date and URL context',async()=>{
  const require=createRequire(import.meta.url);
  const compiled=await build({stdin:{contents:`export {usePartyRegister} from './src/hooks/usePartyRegister'`,resolveDir:process.cwd()},
    bundle:true,write:false,format:'cjs',platform:'node',plugins:[{name:'fixture-router',setup(b){
      b.onResolve({filter:/^@\/lib\/router$/},()=>({path:'router',namespace:'fake'}));
      b.onLoad({filter:/.*/,namespace:'fake'},()=>({contents:`
        export const useSearchParams=()=>{const state=globalThis.__partyRegister;return [new URLSearchParams(state.query),(fn,options)=>{
          state.query=fn(new URLSearchParams(state.query)).toString();state.options=options;
        }]};
      `}));
    }}]});
  const mod={exports:{}};
  new Function('require','module','exports',compiled.outputFiles[0].text)(require,mod,mod.exports);
  const state={query:'tab=aging&from=2026-12-01&to=2026-12-31&dueAsOf='+day};
  globalThis.__partyRegister=state;
  try{
    const stateFor=()=>mod.exports.usePartyRegister('invoices');
    assert.equal(stateFor().tab,'aging');
    stateFor().selectBalance('overdue');
    assert.equal(stateFor().tab,'invoices');
    assert.equal(stateFor().filter,'overdue');
    assert.deepEqual(stateFor().period,{from:'2026-12-01',to:'2026-12-31'});
    assert.equal(stateFor().dueAsOf,day);
    const bookmark=state.query;
    stateFor().setTab('statement');
    assert.equal(stateFor().filter,'all');
    state.query=bookmark;
    assert.equal(stateFor().filter,'overdue');
    stateFor().setPeriod({from:'',to:''});
    assert.equal(stateFor().filter,'overdue');
    stateFor().selectBalance('all');
    assert.equal(state.query,'dueAsOf='+day);
    assert.equal(state.options.replace,true);
  }finally{delete globalThis.__partyRegister;}
});
