export const BATCH_SHELF_LIFE_DAYS = 30;

export function batchExpiryDate(productionDate) {
  if (typeof productionDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(productionDate)) return '';
  const date = new Date(productionDate + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== productionDate) return '';
  date.setUTCDate(date.getUTCDate() + BATCH_SHELF_LIFE_DAYS);
  return date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : '';
}
