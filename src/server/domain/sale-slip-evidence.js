import {canRecordAccountantStock} from '../../lib/accountant-stock-access.js';
import {principalRole} from './roles.js';

const documentTypes = new Set(['SalesOrder','FieldSale']);
const conflict = () => Object.assign(Error('This slip photo is already attached to another sale. Check the original sale.'), {status:409});

export function canReviewSaleSlip(user, employee, {recordedBy,employeeId} = {}) {
  if (!user?.id) return false;
  if (user.role === 'admin') return true;
  if (!employee?.id || employee.status !== 'active' || employee.employee_removed_at || employee.user_id !== user.id) return false;
  const role = principalRole(user,employee), modules = employee.allowed_modules;
  const has = key => !Array.isArray(modules) || modules.includes(key);
  if (canRecordAccountantStock(role,employee,modules) && has('accounting') || role === 'cashier' && has('cashier')) return true;
  return !['admin','driver','hotesse'].includes(role) && (has('sales') || has('commercial')) &&
    (recordedBy === user.id || employeeId === employee.id);
}

// Called with server-verified file identities inside the sale's serializable
// transaction. A unique digest also catches an exact re-upload under a new ID.
export async function claimSaleSlipEvidence(stores,{userId,sourceType,sourceId,employeeId,originalOwnerId},files) {
  if (!userId || !sourceId || !documentTypes.has(sourceType) || !Array.isArray(files) || !files.length || files.length > 8)
    throw Error('Attach a photo of the sales slip before recording the sale.');
  const seen = new Set();
  for (const file of files) {
    if (!file?.id || file.owner_id !== (originalOwnerId || userId) || !/^[a-f0-9]{64}$/.test(file.sha256))
      throw Error('Upload a valid sales slip photo with your own account.');
    if (seen.has(file.sha256)) throw Error('Each slip photo must be a different image.');
    seen.add(file.sha256);
  }
  // A stable locking order avoids deadlocks when two submissions share several images.
  for (const file of [...files].sort((a,b)=>a.sha256.localeCompare(b.sha256))) {
    const id = 'SLP-' + file.sha256, previous = await stores.AuditLog.get(id);
    if (previous) {
      if (previous.action !== 'claim_sale_slip_photo' || previous.module !== 'sale_slips' || previous.audit_source !== 'server_verified' ||
          previous.entity_type !== sourceType || previous.entity_id !== sourceId || previous.sale_slip_file_id !== file.id ||
          previous.sale_slip_owner_id !== file.owner_id || previous.sale_slip_digest !== file.sha256) throw conflict();
      continue;
    }
    try {
      await stores.AuditLog.create({id,action:'claim_sale_slip_photo',module:'sale_slips',entity_type:sourceType,entity_id:sourceId,
        user_id:userId,audit_source:'server_verified',sale_slip_owner_id:file.owner_id,sale_slip_employee_id:employeeId || '',
        sale_slip_digest:file.sha256,sale_slip_file_id:file.id,description:'Recorded private sales slip evidence.'});
    } catch (error) {
      if (error.code === '23505') throw conflict();
      throw error;
    }
  }
  return files.map(file=>'private/' + file.id);
}
