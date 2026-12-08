import {journalDate} from '../server/domain/journal-validation.js';
import {businessDate,parseBusinessTimestamp} from './business-date.js';

function validDate(value) {
  try {
    return !journalDate(value).startsWith('0000-');
  } catch {
    return false;
  }
}

// Dates are inclusive calendar dates, so the selected period is independent of
// the browser's timezone. A null result leaves the last applied report intact.
export function accountingPeriodRange(period, {allowOpenEnded = false, maxDate} = {}) {
  if (!period) return null;

  if (period.mode === 'month') {
    if (typeof period.month !== 'string') return null;
    const from = `${period.month}-01`;
    if (!validDate(from)) return null;
    const end = new Date(from + 'T12:00:00Z');
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    return calendarRange(from, end.toISOString().slice(0,10), maxDate);
  }

  if (period.mode === 'year') {
    if (typeof period.year !== 'string' && !Number.isInteger(period.year)) return null;
    const from = `${period.year}-01-01`;
    return validDate(from) ? calendarRange(from, `${period.year}-12-31`, maxDate) : null;
  }

  if (period.mode !== 'custom') return null;
  const {from = '', to = ''} = period;
  if (!allowOpenEnded && (!from || !to)) return null;
  if (from !== '' && !validDate(from) || to !== '' && !validDate(to)) return null;
  if (maxDate && (from > maxDate || to > maxDate)) return null;
  return from && to && from > to ? null : {from,to};
}

// Completed calendar periods stay whole. Reports that reject future dates
// can select the current month/year through their last available business day.
function calendarRange(from, to, maxDate) {
  if (maxDate && from > maxDate) return null;
  return {from, to:maxDate && to > maxDate ? maxDate : to};
}

// Compare business dates directly and convert timestamped events to the
// Cameroon business calendar. Older timezone-less timestamps are local dates.
export function recordBusinessDate(value) {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? businessDate(value) : '';
  }
  if (typeof value !== 'string' || !validDate(value.slice(0,10))) return '';
  if (value.length === 10) return value;
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) return '';
  const instant = parseBusinessTimestamp(value);
  return Number.isFinite(instant.getTime()) ? businessDate(instant) : '';
}

export function isInDateRange(value, {from = '', to = ''} = {}) {
  if (!from && !to) return true;
  const day = recordBusinessDate(value);
  return Boolean(day) && (!from || day >= from) && (!to || day <= to);
}

// Move by the exact number of included calendar days, even across a leap day.
export function adjacentAccountingRange(from, to, direction) {
  if (![-1,1].includes(direction) || !accountingPeriodRange({mode:'custom',from,to})) return null;
  const start=Date.parse(from+'T00:00:00Z'), end=Date.parse(to+'T00:00:00Z');
  const offset=direction*(end-start+86400000);
  const dates=[start+offset,end+offset].map(value=>new Date(value).toISOString().split('T')[0]);
  return accountingPeriodRange({mode:'custom',from:dates[0],to:dates[1]});
}
