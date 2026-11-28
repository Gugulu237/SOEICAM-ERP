import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';
import sharp from 'sharp';
import {salesSlipImage} from '../src/server/sale-slip-image.js';
import {postgresAdapter} from './helpers/postgres-adapter.mjs';

const photo = (format, background = '#ffffff') => sharp({create:{width:36,height:16,channels:3,background}})[format]().toBuffer();
const makeFile = (bytes,type='image/png') => new File([bytes],'slip',{type});
const actor = (id,role,modules) => ({
  user:{id,role:role==='admin'?'admin':'user'},role,authUserId:'auth-' + id,
  employee:{id:'employee-' + id,user_id:id,status:'active',role,allowed_modules:modules},
});
const seller = actor('seller','commercial',['commercial']);
const other = actor('other','commercial',['commercial']);
const accountant = actor('accounts','warehouse_manager',['accounting']);
const manager = actor('manager','admin');

test('slip decoder verifies actual photo data, type, size and a full readable frame', async () => {
  for (const format of ['jpeg','png','webp']) {
    const bytes = await photo(format);
    assert.match(await salesSlipImage(bytes,'image/' + format),/^[a-f0-9]{64}$/);
    await assert.rejects(salesSlipImage(bytes.subarray(0,14),'image/' + format), {status:400});
    await assert.rejects(salesSlipImage(bytes,format==='jpeg'?'image/png':'image/jpeg'), {status:400});
  }
  for (const [bytes,type] of [[Buffer.from('<svg/>'),'image/jpeg'],[Buffer.from('%PDF'),'application/pdf'],[Buffer.alloc(0),'image/webp'],[Buffer.alloc(20*1024*1024+1),'image/png']])
    await assert.rejects(salesSlipImage(bytes,type), {status:400});
});

// Exercise the actual upload, registry SQL, claim, and signing path. Only the
// private object-storage transport and credential boundary are local fixtures.
async function storageFixture(db) {
  await db.exec(`CREATE SCHEMA erp_private; CREATE SCHEMA storage;
    CREATE TABLE erp_private.files(id text PRIMARY KEY,bucket text,object_key text,owner_id text,original_name text,content_type text,size bigint,access_roles jsonb,legacy_uri text);
    CREATE TABLE storage.objects(bucket_id text,name text,metadata jsonb);
    CREATE TABLE audit_log(id text PRIMARY KEY,user_id text,action text,module text,entity_type text,entity_id text,extra_data jsonb);
    CREATE TABLE field_sale(id text PRIMARY KEY,status text,stock_moved_at text,commercial_id text,receipt_file_uris jsonb,extra_data jsonb);
    CREATE TABLE sales_order(id text PRIMARY KEY,status text,extra_data jsonb);`);
  const sql = postgresAdapter(db), objects = new Map();
  globalThis.__saleSlipDB = sql;
  globalThis.__saleSlipStorage = {storage:{from:bucket=>({
    async upload(key,bytes,{contentType,upsert}) {
      assert.equal(bucket,'soeicam-private'); assert.equal(upsert,false);
      assert.equal(objects.has(key),false); objects.set(key, new Blob([bytes],{type:contentType}));
      await db.query('INSERT INTO storage.objects VALUES ($1,$2,$3)',[bucket,key,JSON.stringify({size:bytes.length,mimetype:contentType})]);
      return {error:null};
    },
    download:key=>({data:objects.get(key)}),
    createSignedUrl:(key,ttl)=>({data:{signedUrl:'signed/' + key + '?ttl=' + ttl}}),
  })}};
  const bundle = await build({entryPoints:['src/server/files.js'],bundle:true,format:'esm',platform:'node',write:false,
    plugins:[{name:'slip-test',setup(builder){
      builder.onResolve({filter:/^server-only$|^\.\/(db|supabase)\.js$/}, args=>({path:args.path,namespace:'slip-test'}));
      builder.onLoad({filter:/.*/,namespace:'slip-test'},args=>({contents:({
        'server-only':'', './db.js':'export const database = () => globalThis.__saleSlipDB;',
        './supabase.js':'export const supabaseAdmin = () => globalThis.__saleSlipStorage;',
      })[args.path]}));
    }}]});
  const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  const stores = {
    AuditLog:{
      async get(id){ const [row] = await sql.unsafe('SELECT * FROM audit_log WHERE id=$1',[id]); return row && {...row,...row.extra_data}; },
      async create({id,user_id,action,module,entity_type,entity_id,...extra}) {
        return db.query('INSERT INTO audit_log VALUES($1,$2,$3,$4,$5,$6,$7)',[id,user_id,action,module,entity_type,entity_id,JSON.stringify(extra)]);
      },
    },
    FieldSale:{ async get(id) { const [row] = await sql.unsafe('SELECT * FROM field_sale WHERE id=$1',[id]); return row && {...row,...row.extra_data}; } },
    SalesOrder:{get:async()=>null},
  };
  const upload = async (ctx, bytes, purpose='sale-slip') => (await api.uploadFile(ctx,makeFile(bytes),true,purpose)).file_uri;
  const claim = (ctx,uris,sourceId,more={})=>api.claimSaleSlipPhotos(ctx,stores,uris,{sourceType:'FieldSale',sourceId,employeeId:seller.employee.id,...more});
  return {api,sql,upload,claim};
}

test('uploaded sale slips are private, authenticated, readable only by authorized staff and usable on exactly one posted source', async () => {
  const db = new PGlite();
  try {
    const {api,sql,upload,claim} = await storageFixture(db);
    const bytes = await photo('png');
    const multipart = new FormData();
    multipart.set('file',makeFile(bytes)); multipart.set('purpose','sale-slip'); multipart.set('private','true');
    const request = () => new Request('https://erp.invalid/api/files',{method:'POST',body:multipart});
    const fields = await api.readUploadForm(request());
    assert.equal(fields.get('purpose'),'sale-slip');
    assert.deepEqual(Buffer.from(await fields.get('file').arrayBuffer()),bytes);
    const encoded = request();
    const inbound = new Request(encoded.url,{method:'POST',headers:encoded.headers,body:await encoded.arrayBuffer()});
    await assert.rejects(api.readUploadForm(inbound,32),{status:413});
    await assert.rejects(api.uploadFile(seller,makeFile(bytes),false,'sale-slip'), {status:400});
    await assert.rejects(upload(actor('driver','driver',['commercial']),bytes), {status:403});
    await assert.rejects(upload(seller,Buffer.from('not a photo')), {status:400});
    const uri = await upload(seller,bytes);
    const [row] = await sql.unsafe('SELECT * FROM erp_private.files WHERE id=$1',[uri.slice(8)]);
    assert.deepEqual(row.access_roles,[]);
    assert.match(row.object_key,/^auth-seller\/sale-slips\/[a-f0-9]{64}\//);
    assert.ok((await api.signedFile(seller,uri)).signed_url);
    await assert.rejects(api.signedFile(other,uri), {status:403});
    await assert.rejects(api.signedFile(accountant,uri), {status:403});
    await assert.rejects(claim(other,[uri],'other-source'), {status:403});
    await assert.rejects(claim(manager,[uri],'other-source'), {status:403});
    for (const invalid of [[],['https://outside.test/receipt'],['private/unknown']]) await assert.rejects(claim(seller,invalid,'new-source'), {status:400});
    await db.query("INSERT INTO field_sale VALUES('abandoned-draft','draft',null,'other',$1,'{}')",[JSON.stringify([uri])]);
    assert.deepEqual(await claim(seller,[uri],'new-source'),[uri]);
    assert.deepEqual(await claim(seller,[uri],'new-source'),[uri]);
    assert.equal((await sql.unsafe('SELECT * FROM audit_log')).length,1);
    for (const reviewer of [accountant,manager,actor('cashier','cashier',['cashier'])]) {
      assert.match((await api.signedFile(reviewer,uri,6000)).signed_url,/ttl=900$/);
    }
    for (const denied of [other,actor('driver','driver',['commercial']),actor('no-accounting','warehouse_manager',['inventory'])])
      await assert.rejects(api.signedFile(denied,uri),{status:403});
    await assert.rejects(claim(seller,[uri],'second-source'), {status:409});
    const duplicate = await upload(other,bytes);
    await assert.rejects(claim(other,[duplicate],'second-source'), {status:409});

    const legacy = await upload(seller,await photo('png','#123456'),'');
    await assert.rejects(claim(seller,[legacy],'no-source'), {status:400});
    await db.query("INSERT INTO field_sale VALUES('pending','submitted','2026-11-28','employee-seller',$1,$2)",
      [JSON.stringify([legacy]),JSON.stringify({recorded_by:'seller',sale_slip_policy:'private-sale-slip-v1'})]);
    await assert.rejects(claim(manager,[legacy],'pending',{originalOwnerId:'seller'}), {status:400});
    await db.query("UPDATE field_sale SET extra_data=extra_data-'sale_slip_policy' WHERE id='pending'");
    assert.deepEqual(await claim(manager,[legacy],'pending',{originalOwnerId:'seller'}),[legacy]);
    const [adopted] = await sql.unsafe('SELECT access_roles FROM erp_private.files WHERE id=$1',[legacy.slice(8)]);
    assert.deepEqual(adopted.access_roles,['proof:sale-slip']);
    assert.match((await api.signedFile(accountant,legacy)).signed_url,/^signed\//);
    await assert.rejects(api.signedFile(other,legacy),{status:403});
    await db.query("UPDATE field_sale SET extra_data=extra_data || '{\"sale_slip_policy\":\"private-sale-slip-v1\"}'::jsonb WHERE id='pending'");
    assert.deepEqual(await claim(manager,[legacy],'pending',{originalOwnerId:'seller'}),[legacy]);
    await assert.rejects(claim(seller,[legacy],'different'), {status:400});
    await db.query('DELETE FROM storage.objects WHERE name=$1',[row.object_key]);
    await assert.rejects(claim(seller,[uri],'new-source'), /missing from storage/);
  } finally {
    delete globalThis.__saleSlipStorage; delete globalThis.__saleSlipDB;
    await db.close();
  }
});
