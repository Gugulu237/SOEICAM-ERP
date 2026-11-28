import {canRecordAccountantStock} from '../../lib/accountant-stock-access.js';
import {businessDate} from '../../lib/business-date.js';
import {recordedStockQuantity, validStockQuantity, stockQuantityTotal} from '../../lib/stock-balance.js';
import {readDegustationHistory} from './central-degustation.js';
import {readRecords, rowsByIds} from './commercial-workspace.js';
import {requireStaff} from './field-ops.js';
import {checkedJournalLines, journalCents, journalDate} from './journal-validation.js';
import {verifyOutletExpiryEvent} from './outlet-expiry-receipts.js';
import {checkedReplacementBatch, verifyOutletReplacementEvidence} from './outlet-replacement-evidence.js';
import {principalRole} from './roles.js';

const roles = ['admin','commercial','employee','warehouse_manager','procurement','cashier','production_manager'];
const denied = () => Object.assign(Error('You do not have access to this promotions report.'), {status:403});

async function moduleAllowed(client, module) {
  try { await client.auth.assertModule?.(module); return true; }
  catch (error) { if (error.status !== 403) throw error; return false; }
}

async function reportScope(client, user) {
  const {employee} = await requireStaff(client, user, roles, 'promotion and exchange history');
  const role = principalRole(user, employee);
  const admin = role === 'admin' && user?.role === 'admin';
  if (!user?.id || !roles.includes(role) || (role === 'admin' && !admin) ||
      (!admin && (employee?.status !== 'active' || employee.employee_removed_at || employee.user_id !== user.id))) throw denied();
  const accounting = canRecordAccountantStock(role, employee, admin ? undefined : employee?.allowed_modules) &&
    await moduleAllowed(client, 'accounting');
  const modules = role === 'commercial' ? ['commercial'] : ['sales','inventory'];
  if (!accounting && !(await Promise.all(modules.map(module => moduleAllowed(client, module)))).some(Boolean)) throw denied();
  return {employee, allEmployees:admin || accounting, costsVisible:admin || accounting, accounting};
}

function indexed(rows, key) {
  const index = new Map();
  for (const row of rows) {
    if (!index.has(row[key])) index.set(row[key], []);
    index.get(row[key]).push(row);
  }
  return index;
}

function quantityOf(lines) {
  const quantities = lines.map(line => recordedStockQuantity(line.quantity));
  return quantities.every(q => validStockQuantity(q) && q > 0) ? stockQuantityTotal(quantities) : null;
}

function tasting(row, costsVisible) {
  const {cost, ...details} = row;
  // Legacy document numbers could recur for another outlet or on another day.
  const id = row.source === 'issued' ? JSON.stringify([row.id,row.date,row.customer_id || '']) : row.id;
  return {...details, id, kind:'degustation', quantity:quantityOf(row.lines), value:costsVisible ? cost ?? null : null};
}

async function tastingHistory(s, scope, from, to) {
  // The central verifier bounds a company-wide request to 366 inclusive days.
  // Keep that bound on each query even for multi-year comparisons.
  const day = 86400000, end = Date.parse(to), rows = [];
  for (let start = Date.parse(from); start <= end;) {
    const stop = Math.min(end, start + 365 * day);
    const window = {from:new Date(start).toISOString().slice(0,10),to:new Date(stop).toISOString().slice(0,10)};
    const verified = await readDegustationHistory(s,scope,window);
    for (const row of verified) rows.push(tasting(row,scope.costsVisible));
    start = stop + day;
  }
  return rows;
}

async function outletReturns(s, period) {
  const events = await readRecords(s.AuditLog, {action:'record_outlet_expiry_receipt',module:'outlet_expiry',outlet_expiry_date:period});
  const ids = events.map(event => event.id);
  const [journals, movements, spoilage] = await Promise.all([
    rowsByIds(s.JournalEntry,'source_document_id',ids,{source_document_type:'OutletExpiryReceipt'}),
    rowsByIds(s.StockMovement,'document_id',ids,{document_type:'OutletExpiryReceipt'}),
    rowsByIds(s.SpoilageRecord,'outlet_expiry_receipt_id',ids),
  ]);
  const byJournal = indexed(await rowsByIds(s.JournalLine,'journal_id',journals.map(j => j.id)), 'journal_id');
  const byReceipt = indexed(journals,'source_document_id'), byMovement = indexed(movements,'document_id'), bySpoilage = indexed(spoilage,'outlet_expiry_receipt_id');
  return Promise.all(events.map(async event => {
    const record = await verifyOutletExpiryEvent(s, event, [
      byReceipt.get(event.id) || [], byMovement.get(event.id) || [], bySpoilage.get(event.id) || [],
      byJournal.get(event.outlet_expiry_proof?.record?.journal_id) || [],
    ]);
    if (record.date !== event.outlet_expiry_date) throw Object.assign(Error('Review the posting date on outlet receipt ' + event.id), {status:409});
    const lines = record.lines.map(line => ({
      product_id:line.product_id, product_name:line.product_name, quantity:line.quantity, unit:line.unit,
      value:line.expired_loss, original_cost:line.original_cost, recovered_value:line.recovered_value,
      recovered:line.recovered.map(({product_id,product_name,quantity,unit,value}) => ({product_id,product_name,quantity,unit,value})),
    }));
    return {id:record.id,kind:'return',date:record.date,recorded_at:record.recorded_at,reference:record.reference,
      employee_id:record.employee_id || record.recorded_by,employee_name:record.recorded_by_name,
      customer_id:record.customer_id,customer_name:record.customer_name,location_id:record.location_id,location_name:record.location_name,
      quantity:quantityOf(lines),value:record.expired_loss,original_cost:record.original_cost,recovered_value:record.recovered_value,
      journal_id:record.journal_id,journal_number:record.journal_number,lines};
  }));
}

// A replacement cost is the carrying value of the fresh goods actually issued.
// Some older exchanges have incomplete evidence. Their quantities remain visible
// and an unknown value propagates to that customer's total.
function replacementValue(row, movements, journal, lines) {
  const amount = row.replacement_cost;
  if (amount == null || !movements.length) return null;
  const product = row.exchange_packaging_replacement_product_id || row.product_id;
  const quantity = row.exchange_packaging_replacement_quantity ?? row.quantity;
  if (movements.some(m => m.product_id !== product || m.status !== 'approved' || m.movement_date !== row.replacement_date ||
      m.total_value == null || (m.journal_id && m.journal_id !== row.journal_id)) || quantityOf(movements) !== Number(quantity)) return null;
  try {
    const cents = journalCents(amount);
    if (movements.reduce((sum, m) => sum + journalCents(m.total_value), 0) !== cents) return null;
    if (!cents && !row.journal_id) return 0;
    if (!journal || journal.status !== 'posted' || journal.reversed_by_journal || journal.source_module !== 'field_returns' ||
        journal.source_document_type !== 'SpoilageRecord' || journal.source_document_id !== row.id || journal.entry_date !== row.replacement_date ||
        journalCents(journal.total_credit) !== cents || journalCents(journal.total_debit) !== cents ||
        lines.some(line => line.status !== 'posted') || journalCents(checkedJournalLines(lines).credit) !== cents) return null;
    return cents / 100;
  } catch { return null; }
}

async function exchanges(s, scope, user, period) {
  const own = scope.allEmployees ? {} : {$or:[{commercial_id:scope.employee.id},{recorded_by:user.id}]};
  // Migrated exchanges may only have replaced_at, recorded as a timestamp.
  // Limit the lookup first, then check the exact Cameroon calendar day.
  const lower = new Date(Date.parse(period.$gte) - 86400000).toISOString().slice(0,10);
  const upper = new Date(Date.parse(period.$lte) + 2 * 86400000).toISOString().slice(0,10);
  const candidates = await readRecords(s.SpoilageRecord, {record_type:{$in:['field_expired_return','',null]},status:'replaced',...own,
    $and:[{$or:[{replacement_date:period},{replacement_date:{$in:['',null]},replaced_at:{$gte:lower,$lte:upper}}]}]});
  const rows = [];
  for (const row of candidates) {
    const stamp = row.replaced_at && new Date(row.replaced_at);
    const date = row.replacement_date || (stamp && Number.isFinite(stamp.getTime()) ? businessDate(stamp) : '');
    if (date >= period.$gte && date <= period.$lte) rows.push({...row,replacement_date:date});
  }
  const [movements, journals, employees] = await Promise.all([
    scope.costsVisible ? rowsByIds(s.StockMovement,'document_id',rows.map(r => r.id),{document_type:'SpoilageRecord',movement_type:'promotional_issue'}) : [],
    scope.costsVisible ? rowsByIds(s.JournalEntry,'id',rows.map(r => r.journal_id)) : [],
    rowsByIds(s.Employee,'user_id',rows.map(r => r.recorded_by)),
  ]);
  const byDocument = indexed(movements,'document_id'), byJournal = new Map(journals.map(row => [row.id,row]));
  const byLine = indexed(await rowsByIds(s.JournalLine,'journal_id',journals.map(j => j.id)), 'journal_id');
  const byLogin = indexed(employees,'user_id');
  return rows.map(r => {
    const matches = byLogin.get(r.recorded_by);
    const recorder = matches?.length === 1 ? matches[0] : null;
    const value = scope.costsVisible ? replacementValue(r,byDocument.get(r.id) || [],byJournal.get(r.journal_id),byLine.get(r.journal_id) || []) : null;
    const line = {product_id:r.product_id,product_name:r.product_name,quantity:r.quantity,unit:r.unit,
      replacement_product_id:r.exchange_packaging_replacement_product_id || r.product_id,
      replacement_product_name:r.exchange_packaging_replacement_product_name || r.product_name,
      replacement_quantity:r.exchange_packaging_replacement_quantity ?? r.quantity};
    return {id:r.id,kind:'exchange',date:r.replacement_date,recorded_at:r.replaced_at,reference:r.replacement_receipt_reference || r.receipt_reference || r.record_number,
      customer_id:r.customer_id,customer_name:r.customer_name,location_id:r.location_id,location_name:r.location_name,
      employee_id:r.commercial_id || recorder?.id || '',employee_name:r.commercial_name || recorder?.full_name || '',
      employee_match_ids:[...new Set([r.commercial_id,recorder?.id].filter(Boolean))],
      ...(scope.allEmployees && recorder ? {recorded_by_employee_id:recorder.id,recorded_by_employee_name:recorder.full_name} : {}),
      quantity:quantityOf([line]),lines:[line],source_order_id:r.source_order_id,source_sale_id:r.source_sale_id,value,
      ...(value != null && r.journal_id ? {journal_id:r.journal_id,journal_number:byJournal.get(r.journal_id)?.journal_number} : {})};
  });
}

// A subsequent supply may fulfill several collected return lines, each with its
// own journal. Show one delivery in customer history, with those lines beneath it.
async function replacementDeliveries(s, scope, user, period) {
  const events = await readRecords(s.AuditLog, {action:'record_outlet_replacement_delivery', module:'outlet_replacements',
    outlet_replacement_date:period, ...(scope.allEmployees ? {} : {user_id:user.id})});
  if (!events.length) return [];
  const [deliveries, employees] = await Promise.all([
    rowsByIds(s.SpoilageRecord, 'outlet_replacement_batch_id', events.map(event => event.id)),
    rowsByIds(s.Employee, 'user_id', events.map(event => event.user_id)),
  ]);
  const ids = deliveries.map(row => row.id);
  const [headers, moves, originalReturns] = await Promise.all([
    rowsByIds(s.JournalEntry,'source_document_id',ids,{source_document_type:'SpoilageRecord'}),
    rowsByIds(s.StockMovement,'document_id',ids,{document_type:'SpoilageRecord'}),
    rowsByIds(s.SpoilageRecord,'id',deliveries.map(row => row.outlet_replacement_receipt_line_id)),
  ]);
  const ledger = indexed(await rowsByIds(s.JournalLine,'journal_id',headers.map(row => row.id)),'journal_id');
  const byBatch = indexed(deliveries,'outlet_replacement_batch_id'), byLogin = indexed(employees,'user_id');
  const journals = indexed(headers,'source_document_id'), movements = indexed(moves,'document_id');
  const originals = new Map(originalReturns.map(row => [row.id,row]));
  const invalid = () => Object.assign(Error('Reconcile the replacement delivery and its original collection before reporting.'),{status:409});
  return events.map(event => {
    const batch = checkedReplacementBatch(event), rows = byBatch.get(batch.id) || [], first = rows[0];
    if (batch.date !== event.outlet_replacement_date || rows.length !== batch.lines.length || !first) throw invalid();
    const matches = byLogin.get(batch.recorded_by), employee = matches?.length === 1 ? matches[0] : null;
    let costCents = 0;
    const lines = rows.map(row => {
      verifyOutletReplacementEvidence(row,event,movements.get(row.id) || [],journals.get(row.id) || [],ledger.get(row.journal_id) || []);
      const original = originals.get(row.outlet_replacement_receipt_line_id);
      if (!original || original.record_type !== 'outlet_expiry_receipt' || original.status !== 'written_off' ||
          original.outlet_expiry_receipt_id !== row.outlet_replacement_receipt_id || original.point_key !== batch.point_key ||
          original.customer_id !== row.customer_id || (original.location_id || '') !== (row.location_id || '') ||
          original.product_id !== row.product_id) throw invalid();
      costCents += journalCents(row.replacement_cost);
      return {product_id:row.product_id,product_name:row.product_name,quantity:row.quantity,unit:row.unit,
        return_reference:original.record_number,
        ...(scope.costsVisible ? {value:row.replacement_cost,journal_id:row.journal_id,journal_number:row.journal_number} : {})};
    });
    return {id:batch.id,kind:'exchange',source:'replacement_delivery',date:batch.date,recorded_at:first.replaced_at,reference:batch.reference,
      employee_id:employee?.id || '',employee_name:employee?.full_name || '',customer_id:first.customer_id,customer_name:first.customer_name,
      location_id:first.location_id,location_name:first.location_name,lines,quantity:quantityOf(lines),value:scope.costsVisible ? costCents/100 : null};
  });
}

async function assignCustomerGroups(s, rows) {
  const customers = await rowsByIds(s.Customer, 'id', rows.map(row => row.customer_id));
  const byId = new Map(customers.map(row => [row.id,row]));
  const parents = await rowsByIds(s.Customer,'id',customers.map(row => row.parent_id).filter(id => !byId.has(id)));
  for (const parent of parents) byId.set(parent.id,parent);
  return rows.map(row => {
    const customer = byId.get(row.customer_id);
    const group = customer?.parent_id || row.customer_id || '';
    return {...row,group_id:group,group_name:customer?.parent_id ? byId.get(group)?.business_name || customer.parent_name || '' :
      row.customer_name || customer?.business_name || '',
      location_id:row.location_id || (customer?.parent_id ? customer.id : ''),
      location_name:row.location_name || (customer?.parent_id ? row.customer_name || customer.business_name : '')};
  });
}

export async function promotionExchangeReport(client, user, body) {
  if (Object.keys(body).some(key => !['action','from','to'].includes(key))) throw denied();
  const scope = await reportScope(client,user);
  const from = journalDate(body.from), to = journalDate(body.to);
  if (from > to) throw Error('Choose a valid reporting period.');
  const s = client.asServiceRole.entities, period = {$gte:from,$lte:to};
  const [giveaways, replacements, returns, deliveries] = await Promise.all([
    tastingHistory(s,scope,from,to),
    exchanges(s,scope,user,period),
    scope.accounting ? outletReturns(s,period) : [],
    replacementDeliveries(s,scope,user,period),
  ]);
  const records = await assignCustomerGroups(s,[...giveaways,...replacements,...returns,...deliveries]);
  return {from,to,records,costs_visible:scope.costsVisible,allEmployees:scope.allEmployees,
    employee:scope.allEmployees ? null : {id:scope.employee.id,full_name:scope.employee.full_name},
    employeeId:scope.allEmployees ? '' : scope.employee.id};
}
