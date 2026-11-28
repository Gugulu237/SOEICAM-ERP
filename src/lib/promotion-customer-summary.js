const kinds = ['degustation', 'exchange', 'return'];

function scaledAmount(value, scale) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const scaled = Number(value) * scale;
  const integer = Math.round(scaled);
  if (scaled < 0 || !Number.isSafeInteger(integer) || Math.abs(scaled - integer) > 0.0001) return null;
  return integer;
}

function addKnown(left, right) {
  if (left === null || right === null) return null;
  const sum = left + right;
  return Number.isSafeInteger(sum) ? sum : null;
}

function totalsFor(records, costsVisible) {
  const totals = Object.fromEntries(['all', ...kinds].map(kind => [
    kind, {count: 0, quantity: 0, value: costsVisible ? 0 : null},
  ]));
  for (const record of records) {
    const quantity = scaledAmount(record.quantity, 1000);
    const value = costsVisible ? scaledAmount(record.value, 100) : null;
    // One value per event. Recovered packaging and original COGS are already
    // reflected in a return's net loss and are shown separately in its details.
    for (const subtotal of [totals.all, totals[record.kind]]) {
      subtotal.count += 1;
      subtotal.quantity = addKnown(subtotal.quantity, quantity);
      subtotal.value = addKnown(subtotal.value, value);
    }
  }
  for (const subtotal of Object.values(totals)) {
    if (subtotal.quantity !== null) subtotal.quantity /= 1000;
    if (subtotal.value !== null) subtotal.value /= 100;
  }
  return totals;
}

function newestFirst(a, b) {
  return b.date.localeCompare(a.date) ||
    String(b.recorded_at || '').localeCompare(String(a.recorded_at || '')) ||
    a.kind.localeCompare(b.kind) || String(a.id).localeCompare(String(b.id));
}

function largestFirst(left, right) {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return right - left;
}

// Input is the period's authorized receipts, each with its own source kind
// and ID. A historical name alone never establishes a customer relationship.
export function promotionCustomerSummary(records, {
  from, to, kind = 'all', employeeId = '', customerId = '', costsVisible = false,
} = {}) {
  const customers = new Map();
  const seen = new Set();
  const included = [];
  for (const record of records) {
    if (!kinds.includes(record.kind) || !record.id || !record.date) continue;
    if ((from && record.date < from) || (to && record.date > to)) continue;
    if (kind !== 'all' && record.kind !== kind) continue;
    if (employeeId && record.employee_id !== employeeId && !record.employee_match_ids?.includes(employeeId)) continue;

    const id = record.group_id || record.customer_id || '';
    const key = id ? 'customer:' + id : 'unassigned';
    if (customerId && key !== customerId && id !== customerId) continue;
    const receiptKey = record.kind + ':' + record.id;
    if (seen.has(receiptKey)) continue;
    seen.add(receiptKey);
    included.push(record);

    const name = id ? record.group_name || record.customer_name || '' : '';
    let group = customers.get(key);
    if (!group) {
      group = {key, customer_id: id, customer_name: name, records: []};
      customers.set(key, group);
    } else if (!group.customer_name && name) {
      group.customer_name = name;
    }
    group.records.push(record);
  }

  const groups = Array.from(customers.values(), group => {
    group.records.sort(newestFirst);
    const totals = totalsFor(group.records, costsVisible);
    return {...group, ...totals.all, totals};
  });
  groups.sort((a, b) => largestFirst(costsVisible ? a.value : a.quantity, costsVisible ? b.value : b.quantity) ||
    a.customer_name.localeCompare(b.customer_name) || a.key.localeCompare(b.key));
  return {groups, totals: totalsFor(included, costsVisible)};
}
