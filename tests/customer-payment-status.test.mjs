import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';
import {postgresAdapter} from './helpers/postgres-adapter.mjs';
import {headquartersDeliveryBalancesQuery,loadCustomerPaymentStatuses} from '../src/lib/customer-billing-summary.js';

test('customer and branch aggregates preserve outstanding field and opening receipts until settlement',async t=>{
  const db=new PGlite({parsers:{1700:Number}});
  t.after(async()=>{delete globalThis.__customerPaymentStatusDb;await db.close();});
  const adapter=postgresAdapter(db);
  let queue=Promise.resolve();
  globalThis.__customerPaymentStatusDb={unsafe:(query,params)=>{
    const next=queue.then(()=>adapter.unsafe(query,params));
    queue=next.catch(()=>{});
    return next;
  }};
  const bundle=await build({entryPoints:['src/server/entities.js'],bundle:true,format:'esm',platform:'node',write:false,plugins:[{
    name:'customer-summary-fixture',setup(b){
      b.onResolve({filter:/^server-only$/},()=>({path:'empty',namespace:'fixture'}));
      b.onResolve({filter:/^\.\/db\.js$/},()=>({path:'db',namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='db'?'export const database=()=>globalThis.__customerPaymentStatusDb;export const transaction=fn=>fn();':''}));
    },
  }]});
  const {entityStore}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const entities={Invoice:entityStore('Invoice'),Payment:entityStore('Payment')};
  await db.exec(`
    CREATE TABLE invoice(id text,customer_id text,location_id text,status text,payment_type text,total numeric,amount_paid numeric,balance numeric,due_date date,extra_data jsonb);
    CREATE TABLE payment(party_id text,payment_type text,status text,amount numeric);
    INSERT INTO invoice VALUES
      ('ordinary','hq','east','posted','cash',50,0,50,'2026-11-01','{}'),
      ('legacy','legacy','east','posted','cash',55,0,55,'2026-11-01','{"field_sale_id":"","opening_batch_id":null}'),
      ('opening','hq','east','partially_paid','cash',100,25,75,'2026-11-01','{"opening_batch_id":"import"}'),
      ('field','hq','east','partially_paid','cash',60,20,40,'2027-01-01','{"field_sale_id":"supply"}'),
      ('received','hq','west','paid','credit',30,30,0,'2026-11-01','{}'),
      ('other','hq','west','posted',NULL,20,0,20,'2027-01-01','{}'),
      ('draft','hq','east','draft','credit',999,0,999,'2026-11-01','{}'),
      ('outside','outside','east','posted','credit',999,0,999,'2026-11-01','{}');
    INSERT INTO payment VALUES ('hq','customer_payment','pending_approval',15),('hq','customer_payment','posted',30),('outside','customer_payment','approved',99);
  `);
  const summary=()=>loadCustomerPaymentStatuses(entities,['hq','legacy','empty','hq'],'2026-12-23');
  assert.deepEqual(await summary(),{
    hq:{status:'overdue',paid:125,outstanding:135,overdue:75,pending:15},
    legacy:{status:'paid',paid:55,outstanding:0,overdue:0,pending:0},
    empty:{status:'no_invoices',paid:0,outstanding:0,overdue:0,pending:0},
  });
  const branchQuery=headquartersDeliveryBalancesQuery({id:'hq'},[{id:'east',parent_id:'hq'}]);
  const dueAtEast=async()=>(await entities.Invoice.aggregate({query:branchQuery,sum:'balance'})).sum_balance;
  assert.equal(await dueAtEast(),40);
  await db.exec("UPDATE invoice SET status='paid', amount_paid=total, balance=0 WHERE id IN ('field','opening')");
  assert.equal(await dueAtEast(),0);
  assert.deepEqual((await summary()).hq,{status:'partially_paid',paid:240,outstanding:20,overdue:0,pending:15});
});

test('large directories group only requested customers and stay within aggregate limits',async()=>{
  const batchSizes=[];
  const aggregate=async options=>{
    const ids=options.query.customer_id?.$in||options.query.party_id.$in;
    assert.equal(options.limit,ids.length);
    assert.ok(['customer_id','party_id'].includes(options.groupBy));
    batchSizes.push(ids.length);
    return {rows:[]};
  };
  const ids=Array.from({length:1001},(_,index)=>String(index));
  const summaries=await loadCustomerPaymentStatuses({Invoice:{aggregate},Payment:{aggregate}},[...ids,...ids.slice(0,3)]);
  assert.equal(Object.keys(summaries).length,1001);
  assert.deepEqual(batchSizes,[1000,1000,1000,1000,1,1,1,1]);
});
