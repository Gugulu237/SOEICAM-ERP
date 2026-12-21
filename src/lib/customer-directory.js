import {customerAcquisitionOwner} from './customer-acquisition.js';

const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase().trim();

export function directoryIndex(customers, locations, people = [], zones = []) {
  const names = new Map(people.map(person => [person.id, person.full_name]));
  const accounts = new Map(customers.map(customer => [customer.id, customer]));
  const zoneNames = new Map(zones.map(zone => [zone.id, zone.name]));
  const points = new Map();
  const agents = new Map(), hosts = new Map();
  for (const location of locations) {
    if (location.is_active === false || !accounts.has(location.customer_id)) continue;
    if (!points.has(location.customer_id)) points.set(location.customer_id, []);
    points.get(location.customer_id).push(location);
  }
  const rows = customers.map(customer => {
    const assigned = new Set();
    const outlets = points.get(customer.id) || [];
    for (const point of outlets) for (const id of point.assigned_hotesse_ids || []) {
      assigned.add(id);
      if (names.has(id)) hosts.set(id, names.get(id));
    }
    const owner = customerAcquisitionOwner(customer);
    if (owner && (names.has(owner) || customer.acquired_by_name || customer.registered_by_name && customer.registered_employee_id === owner))
      agents.set(owner, names.get(owner) || customer.acquired_by_name || customer.registered_by_name);
    const zoneIds = new Set([customer.delivery_zone_id, ...outlets.map(point => point.delivery_zone_id)].filter(Boolean));
    const searchable = normalize([customer.business_name, accounts.get(customer.parent_id)?.business_name, customer.customer_number,
      customer.address, customer.phone, customer.contact_person, customer.town, customer.neighbourhood, customer.acquired_by_name, agents.get(owner),
      ...[...zoneIds].map(id => zoneNames.get(id)), ...outlets.flatMap(point => [point.name, point.address, point.town, point.neighbourhood])].filter(Boolean).join(' '));
    return {customer, owner, assigned, zoneIds, searchable};
  });
  const options = values => [...values].map(([id,name]) => ({id,name})).sort((a,b) => a.name.localeCompare(b.name));
  return {rows, agents:options(agents), hosts:options(hosts)};
}

export function matchingCustomers(index, {search = '', zone = '', host = '', agent = ''}) {
  const words = normalize(search).split(/\s+/).filter(Boolean);
  return index.rows.filter(({owner, assigned, zoneIds, searchable}) =>
    (!agent || (agent === 'unassigned' ? !owner : owner === agent)) &&
    (!host || (host === 'unassigned' ? !assigned.size : assigned.has(host))) &&
    (!zone || (zone === 'unassigned' ? !zoneIds.size : zoneIds.has(zone))) &&
    words.every(word => searchable.includes(word))).map(row => row.customer);
}
