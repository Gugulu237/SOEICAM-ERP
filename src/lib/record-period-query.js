import {accountingPeriodRange} from './accounting-period.js';

// Records use either a business date or an instant. The upper instant boundary
// is exclusive so fractional seconds at the end of a Cameroon day are included.
export function dateRangeQuery(period, {timestamp = false} = {}) {
  const range = accountingPeriodRange({...period, mode:'custom'}, {allowOpenEnded:true});
  if (!range) throw Error('Choose a valid date range.');
  const {from, to} = range;
  if (!timestamp) return {...(from && {$gte:from}), ...(to && {$lte:to})};
  const midnight = day => Date.parse(day + 'T00:00:00+01:00');
  return {
    ...(from && {$gte:new Date(midnight(from)).toISOString()}),
    ...(to && {$lt:new Date(midnight(to) + 86400000).toISOString()}),
  };
}
