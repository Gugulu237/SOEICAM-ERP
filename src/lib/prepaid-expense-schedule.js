import {monthEnd,monthIndex,shiftMonth} from './asset-schedule.js';

export function prepaidInstallments(startMonth, months, total) {
  monthIndex(startMonth);
  if (!Number.isInteger(months) || months < 1 || months > 120 || !Number.isSafeInteger(total) || total < months || total > 1e12) {
    throw Error('Enter a whole XAF premium and a coverage term of 1 to 120 months.');
  }
  const base = Math.floor(total / months), extra = total % months;
  return Array.from({length:months}, (_, index) => {
    const period = shiftMonth(startMonth, index);
    return {period, date:monthEnd(period), amount:base + (index < extra ? 1 : 0)};
  });
}
