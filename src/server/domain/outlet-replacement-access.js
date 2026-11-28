import {canRecordAccountantStock} from '../../lib/accountant-stock-access.js';
import {centralizedInventoryPolicy} from './centralized-inventory-policy.js';
import {requireStaff} from './field-ops.js';
import {outletExpiryPoint} from './outlet-expiry-points.js';
import {principalRole} from './roles.js';

const roles = ['admin','warehouse_manager','commercial','employee','procurement','cashier','production_manager'];
const forbidden = () => Object.assign(Error('Your role does not allow this replacement delivery action.'), {status:403});

async function allowedModule(client, employee, module) {
  if (employee && Array.isArray(employee.allowed_modules) && !employee.allowed_modules.includes(module)) return false;
  try { await client.auth.assertModule?.(module); return true; }
  catch (error) { if (error.status === 403) return false; throw error; }
}

export async function requireOutletReplacementAccess(client, user) {
  const {employee} = await requireStaff(client, user, roles, 'outlet replacements');
  const role = principalRole(user, employee), admin = role === 'admin' && user?.role === 'admin';
  if (!user?.id || !roles.includes(role) || (role === 'admin' && !admin) ||
      (!admin && (employee?.user_id !== user.id || employee.status !== 'active' || employee.employee_removed_at ||
        employee.role_label === 'Unrecognized role'))) throw forbidden();
  const staff = admin ? null : employee;
  const canReview = canRecordAccountantStock(role, employee, staff?.allowed_modules) && await allowedModule(client, staff, 'accounting');
  const sales = (role !== 'commercial' && await allowedModule(client, staff, 'sales')) || await allowedModule(client, staff, 'commercial');
  const reporting = employee?.assigned_role === 'supply_chain_manager' && await allowedModule(client, staff, 'sales_reports');
  if (!canReview && !sales && !reporting) throw forbidden();
  const policy = await centralizedInventoryPolicy(client.asServiceRole.entities);
  // Before the central stock cutover, field sellers only have access to their issued loads.
  if (!policy && !canReview && !reporting && !admin) throw forbidden();
  return {employee, policy, canReview, canDeliver:Boolean(policy && (sales || canReview)), allPoints:true};
}

export async function requireOutletReplacementDelivery(client, user, pointKey) {
  const access = await requireOutletReplacementAccess(client, user);
  if (!access.canDeliver) throw forbidden();
  const point = await outletExpiryPoint(client.asServiceRole.entities, pointKey);
  return {...access, point};
}
