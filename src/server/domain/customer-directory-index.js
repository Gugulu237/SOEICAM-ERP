import {principalRole} from './roles.js';
import {readRecords,rowsByIds} from './commercial-workspace.js';
import {customerAcquisitionOwner} from '../../lib/customer-acquisition.js';

const fields = (row, keys) => Object.fromEntries(keys.split(' ').map(key => [key, row[key]]));
const pointFields = 'id customer_id name address town neighbourhood delivery_zone_id assigned_hotesse_ids is_active';
const customerFields = 'id business_name parent_id customer_number address town neighbourhood delivery_zone_id';

export async function directoryMetadata(stores, customers, visiblePoints) {
  const points = visiblePoints ?? await rowsByIds(stores.CustomerLocation, 'customer_id', customers.map(row => row.id), {is_active:{$ne:false}});
  const ids = [...points.flatMap(point => point.assigned_hotesse_ids || []), ...customers.map(customerAcquisitionOwner)];
  const staff = await rowsByIds(stores.Employee, 'id', ids);
  return {locations:points.map(point => fields(point, pointFields)), people:staff.map(person => fields(person,'id full_name'))};
}

export async function customerDirectoryIndex(client, user) {
  await client.auth.assertModule('customers');
  const staff = await client.auth.staff();
  const role = principalRole(user, staff), stores = client.asServiceRole.entities;
  if (!user?.id || (role !== 'admin' && (!staff?.id || staff.status !== 'active' || staff.employee_removed_at || staff.user_id && staff.user_id !== user.id)))
    throw Object.assign(Error('An active staff account is required.'),{status:403});
  if (role === 'hotesse') {
    const assigned = await readRecords(stores.CustomerLocation, {assigned_hotesse_ids:{$in:[staff.id]}, is_active:{$ne:false}});
    const customers = (await rowsByIds(stores.Customer,'id',assigned.map(point => point.customer_id)))
      .filter(row => row.is_active !== false && !row.customer_removed_at);
    const byId = new Map(customers.map(customer => [customer.id, customer]));
    const parents = await rowsByIds(stores.Customer,'id',customers.map(customer => customer.parent_id));
    const parentNames = new Map(parents.map(parent => [parent.id, parent.business_name]));
    return {points:assigned.filter(point => byId.has(point.customer_id)).map(point => {
      const customer = byId.get(point.customer_id);
      return {...fields(point,'id name address town neighbourhood'), customer:fields(customer,customerFields), parent_name:parentNames.get(customer.parent_id) || ''};
    })};
  }
  let customers;
  if (role === 'commercial') {
    const matches = await readRecords(stores.Customer,{$or:[{acquired_by_id:staff.id},{registered_employee_id:staff.id},{salesperson_id:staff.id}]});
    customers = matches.filter(row => customerAcquisitionOwner(row) === staff.id || row.salesperson_id === staff.id);
  } else {
    customers = await readRecords(client.entities.Customer);
  }
  return directoryMetadata(stores, customers.filter(customer => !customer.customer_removed_at));
}
