import {businessDate,parseBusinessTimestamp} from './business-date.js';

function iso(value) {
  if (!value) return null;
  const time=parseBusinessTimestamp(value);
  return Number.isFinite(time.getTime()) ? time.toISOString() : null;
}

function period(employeeId, startedAt, verifiedFrom) {
  return {
    employee_id: employeeId,
    started_at: startedAt,
    start_date: startedAt ? businessDate(new Date(startedAt)) : null,
    verified_from: verifiedFrom,
    ended_at: null,
    end_date: null,
  };
}

// Older records only have the latest roster timestamp. It proves that the
// current staff were present then, without establishing their original start.
export function assignmentPeriods(location) {
  if (Array.isArray(location?.hotesse_assignment_periods)) return location.hotesse_assignment_periods;
  const evidence=iso(location?.hotesse_assignment_at);
  return (location?.assigned_hotesse_ids || []).map(id=>period(id,null,evidence && businessDate(new Date(evidence))));
}

export function assignedOnDate(location,employeeId,date,today=businessDate()) {
  if (typeof date!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date || date>today || location?.is_active===false) return false;
  return assignmentPeriods(location).some(row=>{
    const firstKnownDay=row.start_date || row.verified_from || today;
    return row.employee_id===employeeId && firstKnownDay<=date && (!row.end_date || date<row.end_date);
  });
}

export function updateAssignmentPeriods(location,employeeIds,at) {
  const now=iso(at), day=businessDate(new Date(now));
  const wanted=new Set(employeeIds), retained=new Set();
  const periods=assignmentPeriods(location).map(row=>{
    if (row.ended_at) return row;
    const current=row.start_date || row.verified_from ? row : {...row,verified_from:day};
    if (wanted.has(row.employee_id)) {
      retained.add(row.employee_id);
      return current;
    }
    return {...current,ended_at:now,end_date:day};
  });
  return periods.concat(employeeIds.filter(id=>!retained.has(id)).map(id=>period(id,now,null)));
}
