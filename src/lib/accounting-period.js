import {journalDate} from '../server/domain/journal-validation.js';

function validDate(value) {
  try {
    return !journalDate(value).startsWith('0000-');
  } catch {
    return false;
  }
}

// Dates are inclusive calendar dates, so the selected period is independent of
// the browser's timezone. A null result leaves the last applied report intact.
export function accountingPeriodRange(period, {allowOpenEnded = false} = {}) {
  if (!period) return null;

  if (period.mode === 'month') {
    if (typeof period.month !== 'string') return null;
    const from = `${period.month}-01`;
    if (!validDate(from)) return null;
    const end = new Date(from + 'T12:00:00Z');
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    return {from, to:end.toISOString().slice(0,10)};
  }

  if (period.mode === 'year') {
    if (typeof period.year !== 'string' && !Number.isInteger(period.year)) return null;
    const from = `${period.year}-01-01`;
    return validDate(from) ? {from, to:`${period.year}-12-31`} : null;
  }

  if (period.mode !== 'custom') return null;
  const {from = '', to = ''} = period;
  if (!allowOpenEnded && (!from || !to)) return null;
  if (from !== '' && !validDate(from) || to !== '' && !validDate(to)) return null;
  return from && to && from > to ? null : {from,to};
}

// Move by the exact number of included calendar days, even across a leap day.
export function adjacentAccountingRange(from, to, direction) {
  if (![-1,1].includes(direction) || !accountingPeriodRange({mode:'custom',from,to})) return null;
  const start=Date.parse(from+'T00:00:00Z'), end=Date.parse(to+'T00:00:00Z');
  const offset=direction*(end-start+86400000);
  const dates=[start+offset,end+offset].map(value=>new Date(value).toISOString().split('T')[0]);
  return accountingPeriodRange({mode:'custom',from:dates[0],to:dates[1]});
}
