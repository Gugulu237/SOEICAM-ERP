import { requireStaff } from './field-ops.js';
import { principalRole } from './roles.js';
import { canRecordAccountantStock } from '../../lib/accountant-stock-access.js';

export async function requireAccountantStock(client, user) {
  const {employee} = await requireStaff(client,user,['admin','warehouse_manager'],'accountant stock entry');
  const role = principalRole(user,employee);
  if (!user?.id || (role==='admin' && user.role!=='admin') || !canRecordAccountantStock(role,employee,role==='admin'?undefined:employee?.allowed_modules) ||
      role!=='admin' && employee?.user_id!==user.id)
    throw Object.assign(Error('Only the Accountant or General Manager can post these stock entries.'),{status:403});
  client.auth.assertModule?.('accounting');
  return {role,employee};
}
