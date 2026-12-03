import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';
import { postgresAdapter } from './postgres-adapter.mjs';

let storeModule;
export async function assetTestDatabase(){
  const db=new PGlite({parsers:{1700:Number}});await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;');
  await db.exec(await readFile(new URL('../../supabase/migrations/202610170001_erp_schema.sql',import.meta.url),'utf8'));
  const adapter=postgresAdapter(db);let queryQueue=Promise.resolve();
  // PGlite describes parameters on one connection; serialize description/bind pairs.
  globalThis.__assetDB={unsafe:(sql,args)=>{const result=queryQueue.then(()=>adapter.unsafe(sql,args));queryQueue=result.catch(()=>{});return result}};let inside=false;
  const transaction=async fn=>{if(inside)return fn();await db.exec('BEGIN');inside=true;try{const result=await fn();await db.exec('COMMIT');return result}catch(e){await db.exec('ROLLBACK');throw e}finally{inside=false}};
  globalThis.__assetTransaction=transaction;
  if(!storeModule){const output=await build({entryPoints:['src/server/entities.js'],bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'asset-stores',setup(b){
    b.onResolve({filter:/^server-only$/},()=>({path:'empty',namespace:'fixture'}));b.onResolve({filter:/(?:^|\/)db\.js$/},()=>({path:'db',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='db'?'export const database=()=>globalThis.__assetDB;export const transaction=fn=>globalThis.__assetTransaction(fn);':''}));
  }}]});storeModule=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));}
  const names=['Account','FixedAsset','DepreciationEntry','JournalEntry','JournalLine','TreasuryAccount','TreasuryTransaction','CompanySettings','AccountingPeriod','AuditLog','PostingRule','Product'];
  const entities=Object.fromEntries(names.map(n=>[n,storeModule.entityStore(n)]));
  const close = async () => {
    delete globalThis.__assetDB;
    delete globalThis.__assetTransaction;
    await db.close();
  };
  return { db, entities, transaction, close };
}
