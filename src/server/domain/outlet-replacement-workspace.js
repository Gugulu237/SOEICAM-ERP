import {requireOutletReplacementAccess} from './outlet-replacement-access.js';
import {outletExpiryPoint, outletExpiryPoints} from './outlet-expiry-points.js';
import {loadOutletReplacementRows} from './outlet-replacement-obligations.js';
import {salesDeliveryPoints} from './sales-delivery-points.js';

const invalid = () => Object.assign(Error('Choose a delivery point belonging to the selected customer.'), {status:400});
const fields = ['id','receipt_id','point_key','customer_id','customer_name','location_id','location_name','reference','date',
  'product_id','product_name','unit','collected_quantity','owed_quantity','issued_quantity','remaining_quantity','eligible_from','status'];

// The sale picker supports both CustomerLocation rows and branches registered as Customers.
// Older receipts can also identify the main address by a dedicated location row.
export async function replacementSupplyPoints(stores, customerId, locationId, headOffice = false) {
  const customer = await outletExpiryPoint(stores, 'customer:' + customerId);
  const choices = await salesDeliveryPoints(stores, customer.customer_id);
  // Field sales explicitly offer "Head office" even when the customer has branches.
  if (headOffice && !locationId) return {pointKey:customer.key, pointKeys:[customer.key, ...mainAddressKeys(choices)]};
  const matches = locationId ? choices.filter(row => row.id === locationId) : choices;
  if ((locationId && matches.length !== 1) || (!locationId && choices.length > 1)) throw invalid();
  const selected = matches[0];
  if (selected?.kind === 'branch') {
    const branch = await outletExpiryPoint(stores, 'customer:' + selected.id);
    const own = await salesDeliveryPoints(stores, branch.customer_id);
    return {pointKey:branch.key, pointKeys:[branch.key, ...mainAddressKeys(own)]};
  }
  if (selected && !selected.customer_reporting_point && !selected.field_main_address) {
    return {pointKey:'location:' + selected.id, pointKeys:['location:' + selected.id]};
  }
  return {pointKey:customer.key, pointKeys:[customer.key, ...mainAddressKeys(choices)]};
}

function mainAddressKeys(points) {
  return points.filter(row => row.kind === 'location' && row.field_main_address && !row.customer_reporting_point)
    .map(row => 'location:' + row.id);
}

export async function outletReplacementWorkspace(client, user, body) {
  const access = await requireOutletReplacementAccess(client, user), stores = client.asServiceRole.entities;
  if (Object.keys(body).some(key => !['action','pointKey','customerId','locationId','headOffice'].includes(key)) ||
      (body.headOffice !== undefined && (typeof body.headOffice !== 'boolean' || body.headOffice && (!body.customerId || body.locationId))) ||
      (body.pointKey && (body.customerId || body.locationId)) || (body.locationId && !body.customerId)) throw invalid();
  let options, pointKey;
  if (body.pointKey) {
    const point = await outletExpiryPoint(stores, body.pointKey);
    options = {pointKey:point.key}; pointKey = point.key;
  } else if (body.customerId) {
    const selected = await replacementSupplyPoints(stores, body.customerId, body.locationId, body.headOffice);
    options = {pointKeys:selected.pointKeys}; pointKey = selected.pointKey;
  } else if (!access.canReview) {
    options = {pointKeys:(await outletExpiryPoints(stores)).map(row => row.key)};
  }
  const records = await loadOutletReplacementRows(stores, options);
  const rows = records.map(record => ({
    ...Object.fromEntries(fields.map(key => [key,record[key]])),
    deliveries:record.deliveries.map(({id,date,reference,quantity}) => ({id,date,reference,quantity})),
  }));
  return {rows,pointKey:pointKey || '',canDeliver:access.canDeliver,canReview:access.canReview,allPoints:access.allPoints};
}
