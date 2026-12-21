import {customerAcquisitionOwner} from '../../lib/customer-acquisition.js';
import { requireStaff, audit } from './field-ops.js';
import { COMMERCIAL_REPORT_ROLES, canViewAllCommercialReports } from '../../lib/operations-access.js';
import { registrationData, customerGpsData, normalizedPhone, reportScope, periodDates, commercialReport } from './commercial-rules.js';
import { commercialRunInventory } from './commercial-runs.js';
import { commercialActor } from './commercial-actor.js';
import { prepareDeliveryDefinition } from './customer-delivery.js';
import { effectiveRole, principalRole } from './roles.js';
import { reportAgentCashDeposit } from './agent-cash-deposit.js';
import { registrationFingerprint } from './commercial-request.js';
import { commercialOrderSales } from './commercial-order-sales.js';
import { stockStaff } from './employee-custody.js';
import { isInDateRange } from '../../lib/accounting-period.js';

// Positional pagination also works with the SDK version used by older functions.
export async function readRecords(entity, query = {}) {
  const rows = [];
  const seen = new Set();
  for (let skip = 0; ; skip += 200) {
    const page = await entity.filter(query, 'id', 200, skip);
    if (!Array.isArray(page)) throw new Error('Could not read all records');
    for (const row of page) {
      if (seen.has(row.id)) throw new Error('Records changed while loading; please retry');
      seen.add(row.id); rows.push(row);
    }
    if (page.length < 200) return rows;
  }
}

const customerView = (c) => ({...Object.fromEntries(['id', 'customer_number', 'parent_id', 'parent_name', 'business_name', 'phone', 'contact_person', 'address', 'town', 'neighbourhood',
  'gps_lat', 'gps_lng', 'gps_accuracy_m', 'gps_captured_at', 'delivery_instructions', 'acquired_by_name', 'acquisition_date',
  'acquisition_verified', 'acquisition_notes', 'acquisition_source', 'registered_by_id', 'registered_employee_id', 'registered_by_name', 'registered_at', 'is_active','delivery_zone_id','delivery_days','route_id','gps_capture_source','delivery_revision'].map((key) => [key, c[key]])), acquired_by_id:customerAcquisitionOwner(c)});

// Older attributed customers can have only a registration timestamp. Include
// those candidates even when they had no sales in the reporting period.
export async function customerAcquisitions(entity, period, agentId) {
  const scope = agentId ? agentId : {$exists:true,$ne:''};
  const rows = await readRecords(entity, {$and:[
    {$or:[{acquired_by_id:scope},{registered_employee_id:scope}]},
    {$or:[{acquisition_date:{$gte:period.from,$lte:period.to}},{acquisition_date:{$in:[null,'']},registered_at:{$exists:true}}]},
  ]});
  return rows.filter(row => {
    const owner = customerAcquisitionOwner(row);
    return owner && (!agentId || owner === agentId) && isInDateRange(row.acquisition_date || row.registered_at, period);
  }).map(row => ({...row, acquired_by_id:customerAcquisitionOwner(row)}));
}

export async function rowsByIds(entity, field, ids, filters = {}) {
  const rows = [];
  const unique = [...new Set(ids)].filter(Boolean);
  for (let i = 0; i < unique.length; i += 100) rows.push(...await readRecords(entity, { ...filters, [field]: { $in: unique.slice(i, i + 100) } }));
  return rows;
}

export async function commercialAction(base44, user, body) {
  const svc = base44.asServiceRole;
  const allowed = body.action === 'commercialPerformance' ? COMMERCIAL_REPORT_ROLES : ['admin', 'commercial'];
  const { employee, role } = await requireStaff(base44, user, allowed, 'commercial customer activity');
  if (role !== 'admin' && employee?.status && employee.status !== 'active') throw new Error('Your staff record is not active');
  if (body.action==='commercialPerformance') {
    if (role==='warehouse_manager' && !canViewAllCommercialReports(role,employee)) throw Object.assign(new Error('Only authorized top management may view company Commercial reports.'),{status:403});
    base44.auth?.assertModule?.(role==='warehouse_manager'?'sales_reports':'commercial');
  }

  if (body.action === 'commercialDepositCash') return reportAgentCashDeposit(base44, user, body);
  if (body.action === 'commercialCashiers') {
    const cashiers = await readRecords(svc.entities.Employee, { status: 'active' });
    return { cashiers: cashiers.filter(e => effectiveRole({ role: 'user' }, e) === 'cashier').map(e => ({ id: e.id, full_name: e.full_name })) };
  }

  if (body.action === 'updateCustomerGps') {
    await commercialActor(base44,user,body.commercialId,'update field customer GPS');
    const customer = await svc.entities.Customer.get(body.customerId);
    if (!customer || customer.is_active === false || (role !== 'admin' && customerAcquisitionOwner(customer) !== employee?.id && customer.salesperson_id !== employee?.id)) throw new Error('You may update only an active customer registered by or assigned to you');
    const changes=await prepareDeliveryDefinition(svc.entities,customerGpsData(body.location || {}),customer,{user});
    const saved = await svc.entities.Customer.update(customer.id, changes);
    return { customer: customerView(saved) };
  }

  if (body.action === 'registerCustomer') {
    const { employee: agent } = await commercialActor(base44, user, body.commercialId, 'registering a field customer');
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.requestKey || '')) throw new Error('Invalid registration request; reopen the form');
    const data = registrationData(body.customer || {}, agent, user.id, new Date().toISOString());
    const fingerprint = registrationFingerprint(data, body.customer || {});
    const customerNumber = `FC-${body.requestKey.toUpperCase()}`;
    const existing = (await readRecords(svc.entities.Customer, { customer_number: customerNumber }))[0];
    if (existing) {
      if (existing.acquired_by_id !== agent.id || existing.registered_by_id !== user.id) throw new Error('This registration reference is already used');
      if (existing.registration_fingerprint && existing.registration_fingerprint !== fingerprint) throw new Error('This registration reference was already used with different customer details. Open the existing customer before continuing.');
      return { customer: customerView(existing), reused: true };
    }
    const customers = await readRecords(svc.entities.Customer);
    const duplicate = customers.some((c) => normalizedPhone(c.phone) === normalizedPhone(data.phone)
      && String(c.business_name || '').trim().toLocaleLowerCase() === data.business_name.toLocaleLowerCase());
    if (duplicate) throw new Error('This customer name and phone are already registered. Select the existing customer in the POS.');
    const possibleDuplicate = customers.some((c) => normalizedPhone(c.phone) === normalizedPhone(data.phone));
    // A retry preserves attribution to the authenticated Commercial.
    const delivery=await prepareDeliveryDefinition(svc.entities,{...data,parent_id:body.customer?.parent_id || '',delivery_zone_id:body.customer?.delivery_zone_id || '',delivery_days:body.customer?.delivery_days || ''},null,{user,role,employee:agent});
    const result = await svc.entities.Customer.upsert([{ ...delivery, customer_number: customerNumber, registration_fingerprint: fingerprint,
      acquisition_notes: possibleDuplicate ? 'Shared phone number: check for an existing customer before verifying.' : '',
    }], { key: ['customer_number', 'acquired_by_id'] });
    const customer = result.records[0];
    if(result.created)await audit(svc,{action:'register_field_customer',module:'customers',entityType:'Customer',entityId:customer.id,userId:user.id,description:'Registered '+customer.business_name+' for '+agent.full_name});
    return { customer: customerView(customer), reused: result.created === 0 };
  }

  if (body.action === 'verifyFieldCustomer') {
    if (role !== 'admin') throw new Error('Only an administrator can verify customer acquisition');
    if (!['pending', 'verified_unique', 'duplicate', 'rejected'].includes(body.status)) throw new Error('Invalid verification status');
    const customer = await svc.entities.Customer.get(body.customerId);
    const owner = customerAcquisitionOwner(customer);
    if (!owner) throw new Error('This customer has no recorded acquisition agent');
    const notes = String(body.notes || '').trim().slice(0, 1000);
    if (['duplicate', 'rejected'].includes(body.status) && !notes) throw new Error('Add a review reason');
    await svc.entities.Customer.update(customer.id, { acquired_by_id:owner, acquisition_verified: body.status, acquisition_notes: notes,
      acquisition_verified_by: user.id, acquisition_verified_at: new Date().toISOString() });
    await audit(svc, { action: 'verify_customer_acquisition', module: 'customers', entityType: 'Customer', entityId: customer.id,
      userId: user.id, description: `Customer acquisition marked ${body.status}`, reason: notes });
    return { success: true };
  }

  const commercialId = reportScope(role, employee, body.commercialId);
  if (body.action === 'commercialDailySupplies') {
    if (!commercialId) throw new Error('Choose a Commercial agent');
    const {from,to}=body.from!=null||body.to!=null?periodDates(body.from,body.to):periodDates(body.date,body.date);
    const singleDay=from===to, dates=singleDay?from:{$gte:from,$lte:to};
    const [fieldSales, inventory, orders] = await Promise.all([
      readRecords(svc.entities.FieldSale, { commercial_id: commercialId, $or:[{transaction_date:dates},{sale_reversal_date:dates}] }),
      singleDay?commercialRunInventory(svc, commercialId, from, {includeCatalogue:body.includeCatalogue===true}):{runs:[],balances:[],products:[]},
      commercialOrderSales(svc, {commercialId,from,to}),
    ]);
    const sales = [...fieldSales.map(sale => ({...sale, source_type:'FieldSale', source_id:sale.id})), ...orders.sales];
    const fields = ['id', 'source_type', 'source_id', 'source_status', 'invoice_id', 'invoice_number', 'sale_number', 'customer_name', 'location_name', 'transaction_date', 'status', 'payment_type', 'total', 'amount_collected', 'amount_due', 'submitted_at', 'driver_name', 'dispatch_id', 'dispatch_number', 'vehicle_name', 'supply_kind', 'sale_reversal'];
    const lines = [...await rowsByIds(svc.entities.FieldSaleLine, 'field_sale_id', fieldSales.map(sale => sale.id)), ...orders.lines];
    const products = await rowsByIds(svc.entities.Product, 'id', lines.map(line => line.product_id));
    const view = (row, keys) => Object.fromEntries(keys.map(key => [key, row[key]]));
    const manifest = await rowsByIds(svc.entities.DispatchLine, 'dispatch_id', inventory.runs.map(run => run.id));
    return { date:singleDay?from:null, from,to, runs: inventory.runs, runBalances: inventory.balances, runProducts: inventory.products,
      runManifest: manifest.map(line => view(line, ['dispatch_id', 'product_id', 'product_name', 'unit', 'loaded_quantity', 'returned_quantity'])),
      sales: sales.map(sale => view(sale, fields)),
      lines: lines.map(line => view(line, ['id', 'sale_id', 'field_sale_id', 'source_type', 'source_id', 'product_id', 'product_name', 'unit', 'quantity'])),
      products: products.map(product => view(product, ['id', 'name', 'inventory_type', 'image_url', 'size', 'flavor'])) };
  }
  if (body.action === 'fieldCustomers') {
    const scope = commercialId || {$exists:true,$ne:''};
    const customers = await readRecords(svc.entities.Customer, {$or:[
      {acquired_by_id:scope}, {registered_employee_id:scope}, ...(commercialId ? [{salesperson_id:commercialId}] : []),
    ]});
    return {customers:customers.filter(customer => {
      const owner = customerAcquisitionOwner(customer);
      return !customer.customer_removed_at && (commercialId ? owner === commercialId || customer.salesperson_id === commercialId : owner);
    }).map(customerView)};
  }

  if (body.action === 'commercialPerformance') {
    const { from, to } = periodDates(body.from, body.to);
    const staff = (await stockStaff(svc.entities, await readRecords(svc.entities.Employee, commercialId ? {id:commercialId} : {})))
      .filter(agent => commercialId || principalRole({role:'user'},agent) === 'commercial');
    const [fieldSales, orders] = await Promise.all([
      readRecords(svc.entities.FieldSale, { ...(commercialId ? { commercial_id: commercialId } : {}),
        $or:[{transaction_date: { $gte: from, $lte: to }},{sale_reversal_date:{$gte:from,$lte:to}}], status: 'approved_posted' }),
      commercialOrderSales(svc, {commercialId, commercialIds:staff.map(agent => agent.id), allCommercial:!commercialId, from, to}),
    ]);
    const sales = [...fieldSales, ...orders.sales];
    const registrations = await customerAcquisitions(svc.entities.Customer, {from,to}, commercialId);
    const supplied = await rowsByIds(svc.entities.Customer, 'id', sales.map((s) => s.customer_id));
    const customers = [...new Map([...registrations, ...supplied].map((c) => [c.id, customerView(c)])).values()];
    const agents = staff.map((s) => ({ id: s.id, full_name: s.full_name, bonus_plan: s.bonus_plan || '' }));
    const lines = [...await rowsByIds(svc.entities.FieldSaleLine, 'field_sale_id', fieldSales.map(sale => sale.id)), ...orders.lines];
    const productRows = await rowsByIds(svc.entities.Product, 'id', lines.map((l) => l.product_id));
    const products = productRows.map((p) => ({ id: p.id, name: p.name, inventory_type: p.inventory_type, image_url: p.image_url, size: p.size, flavor: p.flavor }));
    // A supplied customer may belong to another agent. Keep acquisition counts scoped to the selected agent.
    const reportCustomers = customers.map((c) => commercialId && c.acquired_by_id !== commercialId ? { ...c, acquired_by_id: '' } : c);
    return { ...commercialReport({ agents, customers: reportCustomers, sales, lines, from, to }), products, from, to };
  }
  throw new Error('Unknown commercial action');
}
