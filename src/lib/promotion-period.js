import {businessDate} from './business-date.js';

const isoDay = date => date.toISOString().slice(0,10);
function isDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && isoDay(date) === value;
}

export function initialPromotionPeriod(today=businessDate()) {
  return {preset:'month', month:today.slice(0,7), from:today.slice(0,8)+'01', to:today};
}

export function promotionPeriodRange(period, today=businessDate()) {
  if (!period || !isDay(today)) return null;
  const monthStart = today.slice(0,8)+'01';
  const date = new Date(today+'T12:00:00Z');
  const year = date.getUTCFullYear(), month = date.getUTCMonth();
  switch (period.preset) {
    case 'today': return {from:today, to:today};
    case 'week':
      date.setUTCDate(date.getUTCDate() - (date.getUTCDay()+6)%7);
      return {from:isoDay(date), to:today};
    case 'month': return {from:monthStart, to:today};
    case 'quarter': return {from:isoDay(new Date(Date.UTC(year,month-month%3,1))), to:today};
    case 'year': return {from:today.slice(0,4)+'-01-01', to:today};
    case 'previous_month':
      return {from:isoDay(new Date(Date.UTC(year,month-1,1))), to:isoDay(new Date(Date.UTC(year,month,0)))};
    case 'select_month': {
      const from = period.month+'-01';
      if (!isDay(from) || from > today) return null;
      const first = new Date(from+'T12:00:00Z');
      const last = isoDay(new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)));
      return {from, to:last < today ? last : today};
    }
    case 'custom':
      return isDay(period.from) && isDay(period.to) && period.from<=period.to && period.to<=today
        ? {from:period.from, to:period.to} : null;
    default: return null;
  }
}
