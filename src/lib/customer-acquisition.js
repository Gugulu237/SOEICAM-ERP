import {recordBusinessDate} from './accounting-period.js';

export function customerAcquisitionOwner(customer) {
  if (!customer) return '';
  if (customer.acquired_by_id) return customer.acquired_by_id;
  const fieldRegistration = customer.acquisition_source === 'field_registration'
    || (!customer.acquisition_source && customer.acquisition_verified === 'verified_unique');
  return fieldRegistration ? customer.registered_employee_id || '' : '';
}

// Posted sales keep their acquisition owner, even when another employee serves
// the account. Older records sometimes copied an administrative registrar here.
export function commissionSaleOwner(sale, customer) {
  const saleDate = sale.original_date || sale.date;
  const reviews = (customer?.customer_acquisition_reviews || []).filter(review => review.changes_owner);
  if (saleDate && reviews.length) {
    const effective = reviews.findLast(review => review.effective_date <= saleDate);
    if (effective) return effective.employee_id;
    const first = reviews[0];
    customer = {...customer, acquired_by_id:first.previous_employee_id,
      acquisition_source:first.previous_source, customer_acquisition_assigned_at:first.previous_assigned_at};
  }
  const owner = customerAcquisitionOwner(customer);
  const assignmentDate = recordBusinessDate(customer?.customer_acquisition_assigned_at);
  const beforeAssignment = assignmentDate && saleDate && saleDate < assignmentDate;
  if (Object.hasOwn(sale, 'acquisition_agent_id')) {
    const frozen = sale.acquisition_agent_id;
    if (frozen && frozen === customer?.registered_employee_id) {
      const administrative = ['management_entry','management_assignment'].includes(customer.acquisition_source);
      if (!owner || administrative && (frozen !== owner || beforeAssignment)) return '';
    }
    return frozen || '';
  }
  return beforeAssignment ? '' : owner;
}
