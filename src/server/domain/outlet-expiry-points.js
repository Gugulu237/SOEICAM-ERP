import { readRecords } from './commercial-workspace.js';

const active = c => c && c.is_active !== false && !c.customer_removed_at;
const label = c => c.business_name || c.name || c.customer_number || c.id;
function customerPoint(c) {
  return {key:'customer:' + c.id, kind:'customer', id:c.id, customer_id:c.id, location_id:'', name:label(c), customer_name:label(c)};
}
function locationPoint(l, c) {
  return {key:'location:' + l.id, kind:'location', id:l.id, customer_id:c.id, location_id:l.id, name:l.name || l.id, customer_name:label(c)};
}

function customerGroup(customer, activeCustomers) {
  let group = customer;
  const visited = new Set([group.id]);
  while (activeCustomers.has(group.parent_id)) {
    if (visited.has(group.parent_id)) return customer;
    group = activeCustomers.get(group.parent_id);
    visited.add(group.id);
  }
  return group;
}

export async function outletExpiryPoints(s) {
  const query = {is_active:{$ne:false}};
  const [customers, locations] = await Promise.all([readRecords(s.Customer, query), readRecords(s.CustomerLocation, query)]);
  const byId = new Map(customers.filter(active).map(c => [c.id, c]));
  const groups = new Map();
  for (const customer of byId.values()) {
    const group = customerGroup(customer, byId);
    groups.set(customer.id, {
      group_id: group.id,
      group_name: label(group),
      ...(group.customer_number ? {group_number: group.customer_number} : {}),
    });
  }
  const points = Array.from(byId.values(), customerPoint);
  for (const location of locations) {
    const owner = byId.get(location.customer_id);
    if (owner && !location.customer_reporting_point) points.push(locationPoint(location, owner));
  }
  return points.map(point => ({...point, ...groups.get(point.customer_id)}))
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

export async function outletExpiryPoint(s, key) {
  const match = typeof key === 'string' && /^(customer|location):([^\s:]{1,200})$/.exec(key);
  if (!match) throw Error('Select a registered sales point.');
  if (match[1] === 'customer') {
    const c = await s.Customer.get(match[2]);
    if (active(c)) return customerPoint(c);
  } else {
    const l = await s.CustomerLocation.get(match[2]);
    const c = l && !l.customer_reporting_point && l.is_active !== false && await s.Customer.get(l.customer_id);
    if (active(c)) return locationPoint(l, c);
  }
  throw Error('Select an active registered sales point.');
}

export async function outletExpiryStockLocation(s, point) {
  if (point.kind === 'location') return {id:point.location_id, customer_id:point.customer_id};
  // Assigned representatives report against a generated CustomerLocation.
  // Resolve it even if no longer assigned, retaining its shelf history.
  const generated = await readRecords(s.CustomerLocation, {customer_id:point.customer_id, customer_reporting_point:true});
  if (generated.length > 1) throw Error('Reconcile duplicate shelf reporting locations for this customer.');
  return {id:generated[0]?.id || point.key, customer_id:point.customer_id, customer_reporting_point:true};
}
