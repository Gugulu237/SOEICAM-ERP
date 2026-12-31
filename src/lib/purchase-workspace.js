/* localized-metadata */
import {ui} from './i18n.js';
import { isActiveAccountant } from './accountant-stock-access.js';
export const PURCHASE_ROLES = ['admin', 'warehouse_manager'];
export const PURCHASE_SECTIONS = [
  { key: 'orders', get label(){return ui("Purchase orders");} },
  { key: 'suppliers', get label(){return ui("Suppliers");} },
  { key: 'receiving', get label(){return ui("Receiving");} },
  { key: 'bills', get label(){return ui("Bills");} },
  { key: 'payments', get label(){return ui("Payments");} },
];

export function canRecordPurchaseOrders(role, employee) {
  if (role === 'admin') return true;
  return isActiveAccountant(role, employee) &&
    (!Array.isArray(employee.allowed_modules) || employee.allowed_modules.includes('purchases'));
}

export function purchasePermissions(role, employee) {
  const admin = role === 'admin';
  return { suppliers:admin, purchase:canRecordPurchaseOrders(role, employee), receive:canRecordPurchaseOrders(role, employee), finance:admin, pay:admin, approve:admin };
}

export function purchaseSections(role, employee) {
  if (role === 'admin') return PURCHASE_SECTIONS;
  return canRecordPurchaseOrders(role, employee) ? PURCHASE_SECTIONS.filter(section => ['orders','receiving'].includes(section.key)) : [];
}

export function isUnpaidSupplierBill(bill) {
  return Number(bill.balance) > 0 && !['draft','cancelled','paid'].includes(bill.status);
}

export function purchasePath({ section = 'orders', supplier, supplierTab, order, compose, unpaidOnly } = {}) {
  const params = new URLSearchParams();
  if (section !== 'home') params.set('section', section);
  if (section === 'bills' && unpaidOnly) params.set('tab', 'unpaid');
  if (supplier) params.set('supplier', supplier);
  if (supplierTab) params.set('supplier_tab', supplierTab);
  if (order) params.set('order', order);
  if (compose) params.set('compose', compose);
  return '/purchases' + (params.size ? '?' + params.toString() : '');
}

export function legacySupplierPath(query = {}) {
  return purchasePath({ section: 'suppliers', supplier: typeof query.supplier === 'string' ? query.supplier : undefined, supplierTab: typeof query.supplier_tab === 'string' ? query.supplier_tab : typeof query.tab === 'string' ? query.tab : undefined });
}
