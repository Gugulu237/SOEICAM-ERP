import {createHash,randomUUID} from 'node:crypto';
import {updateAssignmentPeriods} from '../../lib/hotesse-assignments.js';
import {requestFingerprint} from './commercial-request.js';
import {readRecords} from './commercial-workspace.js';
import {parseBusinessTimestamp} from '../../lib/business-date.js';

const hash=value=>createHash('sha256').update(value).digest('hex').slice(0,32);
const sorted=ids=>[...ids].sort();
const sameStaff=(a,b)=>JSON.stringify(sorted(a))===JSON.stringify(sorted(b));

// Before dated memberships, direct-account assignments wrote server-verified
// before/after snapshots. Replay only a continuous sequence ending at the
// current roster. An incomplete or inconsistent trail cannot grant access.
function historicalPeriods(location,events) {
  if(!events?.length)return null;
  const timeline=events.map(event=>({...event,time:parseBusinessTimestamp(event.created_date).getTime()})).sort((a,b)=>a.time-b.time);
  if(timeline.some(event=>!event.created_date || !Number.isFinite(event.time)||!Array.isArray(event.previous_employee_ids)||!Array.isArray(event.assigned_employee_ids)))return null;
  let previous=timeline[0].previous_employee_ids;
  let snapshot={assigned_hotesse_ids:previous,hotesse_assignment_at:new Date(timeline[0].time).toISOString()};
  for(const event of timeline){
    if(!sameStaff(previous,event.previous_employee_ids))return null;
    previous=event.assigned_employee_ids;
    snapshot={hotesse_assignment_periods:updateAssignmentPeriods(snapshot,previous,new Date(event.time))};
  }
  return sameStaff(previous,location.assigned_hotesse_ids||[]) ? snapshot.hotesse_assignment_periods : null;
}

export async function withAssignmentHistory(svc,locations) {
  const ids=locations.filter(row=>row?.customer_reporting_point&&!Array.isArray(row.hotesse_assignment_periods)).map(row=>row.id);
  if(!ids.length || !svc.entities.AuditLog?.filter)return locations;
  const byLocation=new Map();
  for(let offset=0;offset<ids.length;offset+=100){
    const events=await readRecords(svc.entities.AuditLog,{action:'assign_customer_hotesse',entity_type:'CustomerLocation',entity_id:{$in:ids.slice(offset,offset+100)},audit_source:'server_verified'});
    for(const event of events){
      if(event.action!=='assign_customer_hotesse'||event.entity_type!=='CustomerLocation'||event.audit_source!=='server_verified'||!/^hotesse-assign-[a-f0-9]{32}$/.test(event.id)||!event.hotesse_assignment_payload)continue;
      const rows=byLocation.get(event.entity_id)||[];
      rows.push(event);byLocation.set(event.entity_id,rows);
    }
  }
  return locations.map(location=>{
    const periods=historicalPeriods(location,byLocation.get(location?.id));
    return periods?{...location,hotesse_assignment_periods:periods}:location;
  });
}

export async function readReportingLocation(svc,id) {
  const location=await svc.entities.CustomerLocation.get(id);
  return (await withAssignmentHistory(svc,[location]))[0];
}

export async function assignCustomerHotesse(svc,user,body,customer,employeeIds,outlet) {
  // Older outlet forms did not issue request keys or send the displayed roster.
  const key=outlet && body.requestKey===undefined ? randomUUID() : body.requestKey;
  const expected=outlet && body.expectedEmployeeIds===undefined ? outlet.assigned_hotesse_ids||[] : body.expectedEmployeeIds;
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(key||''))throw Error('Reopen the assignment form for a valid reference.');
  if(!Array.isArray(expected)||expected.length>20||expected.some(id=>typeof id!=='string'||!id))throw Error('Reload the customer assignments before saving.');
  const s=svc.entities,id=outlet?.id||'customer-report-'+hash(customer.id),auditId='hotesse-assign-'+hash(user.id+':'+key);
  const fingerprint=requestFingerprint({customerId:customer.id,...(outlet?{locationId:id}:{}),employeeIds:sorted(employeeIds),expectedEmployeeIds:sorted(expected),
    ...(Object.hasOwn(body,'expectedAssignmentVersion') && {expectedAssignmentVersion:body.expectedAssignmentVersion})});
  const previous=await s.AuditLog.get(auditId);
  if(previous){
    if(previous.hotesse_assignment_payload!==fingerprint)throw Error('This assignment reference was already used with different details.');
    return {location:await readReportingLocation(svc,id),reused:true};
  }
  const existing=outlet||await readReportingLocation(svc,id);
  if(existing&&(existing.customer_id!==customer.id||(!outlet&&!existing.customer_reporting_point)||existing.is_active===false))throw Error('This reporting location needs management review.');
  if(JSON.stringify(sorted(existing?.assigned_hotesse_ids||[]))!==JSON.stringify(sorted(expected)))throw Error('Customer assignments changed. Reload before saving.');
  if(Object.hasOwn(body,'expectedAssignmentVersion') && body.expectedAssignmentVersion!==(existing?.hotesse_assignment_version||null))throw Error('Customer assignments changed. Reload before saving.');
  if(!existing&&!employeeIds.length)throw Error('Select at least one active Hotesse worker.');
  const at=new Date().toISOString();
  const periods=updateAssignmentPeriods(existing,employeeIds,at);
  const values={assigned_hotesse_ids:periods.filter(row=>!row.ended_at).map(row=>row.employee_id),
    hotesse_assignment_periods:periods,hotesse_assignment_version:auditId,customer_name:customer.business_name,
    hotesse_assignment_by:user.id,hotesse_assignment_at:at};
  let location;
  if(existing)location=await s.CustomerLocation.update(id,values);
  else {
    const contact=Object.fromEntries(['address','town','neighbourhood','contact_person','phone','gps_lat','gps_lng','gps_accuracy_m','delivery_instructions'].map(key=>[key,customer[key]]));
    const saved=await s.CustomerLocation.upsert([{id,customer_id:customer.id,name:customer.business_name,customer_reporting_point:true,is_active:true,...contact,...values}],{key:['id'],updateExisting:false});
    location=saved.records[0];
    if(location.hotesse_assignment_version!==auditId)throw Error('Customer assignments changed. Reload before saving.');
  }
  await s.AuditLog.create({id:auditId,action:outlet?'assign_outlet_hotesse':'assign_customer_hotesse',module:'outlets',entity_type:'CustomerLocation',entity_id:id,user_id:user.id,audit_source:'server_verified',hotesse_assignment_payload:fingerprint,previous_employee_ids:existing?.assigned_hotesse_ids||[],assigned_employee_ids:employeeIds,description:'Updated reporting staff for '+customer.business_name});
  return {location};
}
