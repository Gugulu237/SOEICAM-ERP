import 'server-only';
import { randomUUID } from 'node:crypto';
import { database } from './db.js';
import { supabaseAdmin } from './supabase.js';
import { requireActiveContext, forbidden } from './access.js';
import { assertModule } from './domain/role-catalogue.js';
import { principalRole } from './domain/roles.js';
import { canReviewSaleSlip, claimSaleSlipEvidence } from './domain/sale-slip-evidence.js';
import { salesSlipImage } from './sale-slip-image.js';

export const MAX_FILE_SIZE = 20 * 1024 * 1024;
export async function readUploadForm(request, limit = MAX_FILE_SIZE + 1024 * 1024) {
  const tooLarge = () => Object.assign(Error('File is too large.'),{status:413});
  if (Number(request.headers.get('content-length')) > limit) throw tooLarge();
  if (!request.body) throw Object.assign(Error('Choose a file to upload.'),{status:400});
  let received = 0;
  const boundedBody = request.body.pipeThrough(new TransformStream({transform(chunk,controller) {
    received += chunk.byteLength;
    if (received > limit) throw tooLarge();
    controller.enqueue(chunk);
  }}));
  try {
    return await new Response(boundedBody,{headers:{'Content-Type':request.headers.get('content-type') || ''}}).formData();
  } catch (error) {
    if (received > limit) throw tooLarge();
    throw error;
  }
}
const formats = { 'image/jpeg':'jpg', 'image/png':'png', 'image/webp':'webp', 'image/gif':'gif', 'application/pdf':'pdf' };
const receiptPhotoTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const invalidReceipt = message => Object.assign(new Error(message), { status:400 });
function receiptReferences(uris) {
  if (!Array.isArray(uris) || uris.length < 1 || uris.length > 8) throw invalidReceipt('Attach 1 to 8 photos of the supply receipt before submitting this sale.');
  if (uris.some(uri => typeof uri !== 'string' || uri.length > 2000 || !/^private\/[^\s?#\\]+$/.test(uri) || uri.split('/').some(part => !part || part === '.' || part === '..'))) throw invalidReceipt('Receipt photos must be uploaded private attachments.');
  if (new Set(uris).size !== uris.length) throw invalidReceipt('Each receipt photo must be a different uploaded attachment.');
  return uris;
}
const fileBytes = value => (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) ? Number(value) : NaN;

// Pure proof check, also used with an injected registry lookup in offline tests.
// The stored object fields must come from Storage, never from the sale payload.
export function assertReceiptPhotoFiles(context, uris, files, {ownerId} = {}) {
  const role = requireActiveContext(context), references = receiptReferences(uris), accepted = new Set();
  if (!Array.isArray(files)) throw invalidReceipt('The uploaded receipt photos could not be verified.');
  return references.map(uri => {
    const matches = files.filter(file => file?.id === uri.slice(8) || file?.legacy_uri === uri);
    if (matches.length !== 1) throw invalidReceipt('A receipt photo was not found. Upload the photo again before submitting.');
    const file = matches[0];
    if (file.bucket !== 'soeicam-private') throw invalidReceipt('Receipt photos must be private uploaded attachments.');
    if (ownerId ? file.owner_id !== ownerId : file.owner_id !== context.user.id && !(role === 'admin' && Array.isArray(file.access_roles) && file.access_roles.includes('admin'))) throw forbidden('Use receipt photos uploaded by your own account.');
    const size = fileBytes(file.size);
    if (!receiptPhotoTypes.has(file.content_type) || !Number.isSafeInteger(size) || size <= 0 || size > MAX_FILE_SIZE) throw invalidReceipt('Receipt photos must be JPEG, PNG or WebP images up to 20 MB.');
    if (typeof file.object_key !== 'string' || !file.object_key || file.stored_object_key !== file.object_key || file.stored_bucket !== file.bucket) throw invalidReceipt('A receipt photo is missing from storage. Upload the photo again before submitting.');
    const storedSize = file.stored_metadata?.size, storedType = file.stored_metadata?.mimetype;
    if ((storedSize !== undefined && fileBytes(storedSize) !== size) || (storedType !== undefined && storedType !== file.content_type)) throw invalidReceipt('A receipt photo does not match its uploaded file. Upload the photo again.');
    if (typeof file.id !== 'string' || !file.id || accepted.has(file.id)) throw invalidReceipt('Each receipt photo must be a different uploaded attachment.');
    accepted.add(file.id);
    return `private/${file.id}`;
  });
}

async function receiptFiles(values) {
  const ids = values.map((_, index) => `$${index + 1}`).join(','), aliases = values.map((_, index) => `$${index + values.length + 1}`).join(',');
  return database().unsafe(
    `SELECT f.*, o.name AS stored_object_key, o.bucket_id AS stored_bucket, o.metadata AS stored_metadata FROM erp_private.files f LEFT JOIN storage.objects o ON o.bucket_id = f.bucket AND o.name = f.object_key WHERE f.id IN (${ids}) OR f.legacy_uri IN (${aliases})`,
    [...values.map(uri => uri.slice(8)), ...values],
  );
}
export async function validateReceiptPhotos(context, uris, { lookup, employeeId } = {}) {
  const role = requireActiveContext(context);
  const references = receiptReferences(uris);
  const files = await (lookup || receiptFiles)(references);
  const validated = assertReceiptPhotoFiles(context, references, files);
  if (employeeId && role === 'admin') {
    const principal = 'employee:' + employeeId;
    for (const uri of validated) await database().unsafe('UPDATE erp_private.files SET access_roles = access_roles || jsonb_build_array($2::text) WHERE id = $1 AND NOT access_roles @> jsonb_build_array($2::text)', [uri.slice(8), principal]);
  }
  return validated;
}

const slipFolder = '/sale-slips/';
const adoptedSlipAccess = 'proof:sale-slip';
function stagedDigest(file) {
  const match = /^[^/]+\/sale-slips\/([a-f0-9]{64})\/([^/]+)\.(jpg|png|webp)$/.exec(file.object_key);
  return match && match[2] === file.id && match[3] === formats[file.content_type] ? match[1] : null;
}

async function previouslyUsedSlip(files, sourceType, sourceId) {
  const aliases = JSON.stringify(files.flatMap(file=>[`private/${file.id}`,file.legacy_uri].filter(Boolean)));
  const [other] = await database().unsafe(`WITH refs AS (SELECT jsonb_array_elements_text($1::jsonb) AS uri)
    SELECT s.id FROM public.field_sale s WHERE ($2::text<>'FieldSale' OR s.id<>$3)
      AND (COALESCE(s.stock_moved_at,'')<>'' OR s.status='approved_posted') AND
      EXISTS(SELECT 1 FROM refs WHERE s.receipt_file_uris @> jsonb_build_array(refs.uri))
    UNION ALL SELECT s.id FROM public.sales_order s WHERE ($2::text<>'SalesOrder' OR s.id<>$3)
      AND (s.status='invoiced' OR COALESCE(s.extra_data->>'invoice_id','')<>'') AND
      EXISTS(SELECT 1 FROM refs WHERE s.extra_data->'receipt_file_uris' @> jsonb_build_array(refs.uri))
    LIMIT 1`, [aliases,sourceType,sourceId]);
  return Boolean(other);
}

export async function claimSaleSlipPhotos(context, stores, uris, options) {
  requireActiveContext(context);
  const references = receiptReferences(uris), {sourceType,sourceId,originalOwnerId} = options;
  if (!['SalesOrder','FieldSale'].includes(sourceType) || typeof sourceId !== 'string' || !sourceId) throw invalidReceipt('Choose a valid source sale.');
  const files = await receiptFiles(references);
  const canonical = assertReceiptPhotoFiles(context,references,files,{ownerId:originalOwnerId || context.user.id});
  const ordered = canonical.map(uri=>files.find(file=>file.id === uri.slice(8)));
  const hasLegacyUpload = ordered.some(file=>!stagedDigest(file));
  if (hasLegacyUpload && sourceType !== 'FieldSale') throw invalidReceipt('Upload the sales slip from the sale form before posting.');
  let legacyNeedsExistingClaim = false;
  if (originalOwnerId || hasLegacyUpload) {
    const source = await stores[sourceType].get(sourceId);
    const sourceOwner = source?.sales_supply_recorded_by || source?.recorded_by;
    const saved = source?.receipt_file_uris;
    if (sourceOwner !== (originalOwnerId || context.user.id) || !Array.isArray(saved) || saved.length !== ordered.length ||
        !ordered.every(file=>saved.includes('private/' + file.id) || (file.legacy_uri && saved.includes(file.legacy_uri)))) {
      throw invalidReceipt('Upload the sales slip from the sale form before posting.');
    }
    legacyNeedsExistingClaim = !!source.sale_slip_policy;
  }
  if (await previouslyUsedSlip(ordered,sourceType,sourceId))
    throw Object.assign(Error('This slip photo is already attached to another sale. Check the original sale.'),{status:409});
  const proofs = [];
  for (const file of ordered) {
    let sha256 = stagedDigest(file);
    if (!sha256) {
      const {data,error} = await supabaseAdmin().storage.from(file.bucket).download(file.object_key);
      if (error || !data || data.size !== Number(file.size)) throw invalidReceipt('The saved slip photo could not be verified. Upload it again.');
      sha256 = await salesSlipImage(new Uint8Array(await data.arrayBuffer()),file.content_type);
      if (legacyNeedsExistingClaim && !(await stores.AuditLog.get('SLP-' + sha256))) {
        throw invalidReceipt('Upload the sales slip from the sale form before posting.');
      }
    }
    proofs.push({id:file.id,owner_id:file.owner_id,sha256});
  }
  const claimed = await claimSaleSlipEvidence(stores,{...options,userId:context.user.id},proofs);
  // Adopted legacy uploads keep their original storage keys. Bind signing to
  // the recorded sale instead of granting their old, broader upload-role ACL.
  for (const file of ordered.filter(file=>!stagedDigest(file) && !file.access_roles?.includes(adoptedSlipAccess))) {
    await database().unsafe('UPDATE erp_private.files SET access_roles=jsonb_build_array($2::text) WHERE id=$1',[file.id,adoptedSlipAccess]);
  }
  return claimed;
}
export function canReadPrivateFile(context, file) {
  const role = requireActiveContext(context);
  return !!file && file.bucket === 'soeicam-private' && (file.owner_id === context.user.id || file.access_roles?.includes(role) || (context.employee?.id && file.access_roles?.includes('employee:' + context.employee.id)));
}
// Existing driver uploads retain their original ACLs. Operations management may
// also open evidence actually referenced by a protected driver activity report.
export async function canReadDeliveryProof(context, file) {
  const role = requireActiveContext(context);
  if (role !== 'production_manager' || !file || file.bucket !== 'soeicam-private') return false;
  const [report] = await database().unsafe('SELECT id FROM public.driver_activity WHERE proof_file_uris @> jsonb_build_array($1::text) OR ($2::text IS NOT NULL AND proof_file_uris @> jsonb_build_array($2::text)) LIMIT 1', [`private/${file.id}`, file.legacy_uri || null]);
  return !!report;
}
export async function canReadExpiredReturnProof(context, file) {
  const role = requireActiveContext(context), manager = ['admin', 'warehouse_manager', 'production_manager'].includes(role);
  if ((!manager && !['driver', 'commercial'].includes(role)) || file?.bucket !== 'soeicam-private') return false;
  try { assertModule(context, role === 'commercial' ? 'commercial' : 'distribution'); } catch { return false; }
  const [record] = await database().unsafe(`SELECT id FROM public.spoilage_record WHERE extra_data->>'record_type'='field_expired_return'
    AND ((COALESCE(extra_data->'receipt_file_uris','[]'::jsonb) || COALESCE(extra_data->'replacement_receipt_file_uris','[]'::jsonb)) @> jsonb_build_array($1::text)
      OR ($2::text IS NOT NULL AND (COALESCE(extra_data->'receipt_file_uris','[]'::jsonb) || COALESCE(extra_data->'replacement_receipt_file_uris','[]'::jsonb)) @> jsonb_build_array($2::text)))
    AND ($3::boolean OR extra_data->>$4::text=$5::text) LIMIT 1`, [`private/${file.id}`, file.legacy_uri || null, manager, role === 'driver' ? 'driver_id' : 'commercial_id', context.employee?.id || '']);
  return !!record;
}
export async function validateExpenseReceipt(context, uri) {
  requireActiveContext(context);
  if (typeof uri !== 'string' || !uri.startsWith('private/') || uri.length > 2000) throw new Error('Upload a private expense receipt first.');
  const [file] = await database().unsafe('SELECT f.*, o.name AS stored_object_key FROM erp_private.files f LEFT JOIN storage.objects o ON o.bucket_id=f.bucket AND o.name=f.object_key WHERE f.id=$1 OR f.legacy_uri=$2 LIMIT 1', [uri.slice(8), uri]);
  if (!canReadPrivateFile(context, file) || !file.stored_object_key || !['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'].includes(file.content_type) || !(Number(file.size) > 0 && Number(file.size) <= MAX_FILE_SIZE)) throw new Error('This expense receipt is not an accessible stored image or PDF.');
  return `private/${file.id}`;
}
function slipModule(context, ...modules) {
  return modules.some(module=>{
    try { assertModule(context,module); return true; }
    catch (error) { if(error.status !== 403) throw error; return false; }
  });
}
function canUploadSlip(context) {
  const {user,employee} = context, role = principalRole(user,employee);
  if (role==='admin') return user.role==='admin' && slipModule(context,'sales','commercial','accounting');
  if (!employee || employee.status!=='active' || employee.user_id!==user.id || employee.employee_removed_at ||
      ['hotesse','driver'].includes(role)) return false;
  return role==='commercial' ? slipModule(context,'commercial') : slipModule(context,'sales','commercial','accounting');
}

export async function uploadFile(context, file, privateFile, purpose) {
  const role = requireActiveContext(context);
  const saleSlip = purpose==='sale-slip';
  if (purpose && !saleSlip || saleSlip && !privateFile) throw invalidReceipt('Sales slip photos must be private uploads.');
  if (saleSlip && !canUploadSlip(context)) throw forbidden('Your role cannot upload a sales slip.');
  if (!privateFile && !['admin','production_manager','warehouse_manager','procurement'].includes(role)) throw forbidden('Product images require an inventory manager.');
  if (!file || typeof file.arrayBuffer !== 'function' || !formats[file.type] || !file.size || file.size > MAX_FILE_SIZE) throw new Error('Choose a JPEG, PNG, WebP, GIF or PDF up to 20 MB.');
  if (!privateFile && file.type === 'application/pdf') throw new Error('Product images must be images.');
  const id = randomUUID(), bucket = privateFile ? 'soeicam-private' : 'soeicam-public';
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength!==file.size) throw invalidReceipt('The uploaded size does not match the file.');
  const digest = saleSlip && await salesSlipImage(bytes,file.type);
  const directory = saleSlip ? context.authUserId + slipFolder + digest : context.authUserId;
  const objectKey = `${directory}/${id}.${formats[file.type]}`;
  const client = supabaseAdmin();
  const { error } = await client.storage.from(bucket).upload(objectKey, bytes, { contentType:file.type, upsert:false });
  if (error) throw new Error('File storage is unavailable. Check that the Supabase buckets have been created.');
  const access = saleSlip ? [] : ['admin',...({ commercial:['cashier'],driver:['warehouse_manager'],hotesse:[],cashier:['cashier','production_manager'] }[role] || ['cashier','production_manager'])];
  try {
    await database().unsafe('INSERT INTO erp_private.files (id,bucket,object_key,owner_id,original_name,content_type,size,access_roles) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::text::jsonb)',[id,bucket,objectKey,context.user.id,String(file.name).slice(0,255),file.type,file.size,JSON.stringify(access)]);
  } catch (error) { await client.storage.from(bucket).remove([objectKey]); throw error; }
  if (privateFile) return { file_uri:`private/${id}` };
  return { file_url:client.storage.from(bucket).getPublicUrl(objectKey).data.publicUrl };
}
export async function canOpenSaleSlip(context,file) {
  if (!file || file.bucket!=='soeicam-private' || !receiptPhotoTypes.has(file.content_type)) return false;
  if (context.user.role==='admin' && !slipModule(context,'sales','accounting','cashier','commercial')) return false;
  const staged = stagedDigest(file);
  if (staged && file.owner_id===context.user.id && canUploadSlip(context)) return true;
  const [claim] = await database().unsafe(`SELECT user_id,extra_data FROM public.audit_log
    WHERE module='sale_slips' AND action='claim_sale_slip_photo' AND extra_data->>'sale_slip_file_id'=$1
    AND extra_data->>'audit_source'='server_verified' AND entity_type IN ('FieldSale','SalesOrder') AND entity_id<>''
    AND id='SLP-' || (extra_data->>'sale_slip_digest') AND ($2::text IS NULL OR id='SLP-' || $2::text)
    LIMIT 1`,[file.id,staged]);
  if (claim && claim.extra_data?.sale_slip_owner_id===file.owner_id)
    return canReviewSaleSlip(context.user,context.employee,{recordedBy:claim.user_id,employeeId:claim.extra_data.sale_slip_employee_id}) ||
      canReviewSaleSlip(context.user,context.employee,{recordedBy:file.owner_id});
  if (staged || file.object_key.includes(slipFolder) || file.access_roles?.includes(adoptedSlipAccess)) return false;
  // Historical field receipts may have no sale-slip claim. Only a photo
  // actually attached to a recorded sale qualifies for sales review.
  const [oldSale] = await database().unsafe(`SELECT commercial_id, extra_data->>'recorded_by' AS recorder FROM public.field_sale
    WHERE status<>'draft' AND (receipt_file_uris @> jsonb_build_array($1::text) OR
    ($2::text IS NOT NULL AND receipt_file_uris @> jsonb_build_array($2::text))) LIMIT 1`,
    ['private/' + file.id,file.legacy_uri || null]);
  return !!oldSale && canReviewSaleSlip(context.user,context.employee,{recordedBy:oldSale.recorder,employeeId:oldSale.commercial_id});
}

export async function signedFile(context, uri, seconds = 300) {
  requireActiveContext(context);
  if (typeof uri !== 'string' || !uri.startsWith('private/') || uri.length > 2000) throw new Error('Invalid private file reference.');
  const [file] = await database().unsafe('SELECT * FROM erp_private.files WHERE id = $1 OR legacy_uri = $2 LIMIT 1',[uri.slice(8),uri]);
  if (!file) throw forbidden('This attachment is not available to your account.');
  const saleSlip = file.object_key?.includes(slipFolder) || file.access_roles?.includes(adoptedSlipAccess);
  const allowed = saleSlip ? await canOpenSaleSlip(context,file) : canReadPrivateFile(context,file) ||
    await canReadDeliveryProof(context,file) || await canReadExpiredReturnProof(context,file) || await canOpenSaleSlip(context,file);
  if (!allowed) throw forbidden('This attachment is not available to your account.');
  const ttl = Math.min(900,Math.max(30,Number(seconds) || 300));
  const { data,error } = await supabaseAdmin().storage.from(file.bucket).createSignedUrl(file.object_key,ttl);
  if (error) throw new Error('Unable to open this attachment.');
  return { signed_url:data.signedUrl };
}
