import { normalizeRole } from '../server/domain/roles.js';

// warehouse_manager is the historical key for the Accountant. Other jobs
// can share its template; a module grant alone does not grant this posting role.
export function isActiveAccountant(role, employee) {
  return normalizeRole(role) === 'warehouse_manager' && employee?.status === 'active' &&
    !employee.employee_removed_at && normalizeRole(employee.assigned_role || employee.role) === 'warehouse_manager';
}

export function canRecordAccountantStock(role, employee, modules) {
  if (Array.isArray(modules) && !modules.includes('accounting')) return false;
  return role === 'admin' || isActiveAccountant(role, employee);
}
