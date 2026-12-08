export const businessTimeZone = 'Africa/Douala';
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: businessTimeZone, year: 'numeric', month: '2-digit', day: '2-digit'
});

export const businessDate = (date = new Date()) => formatter.format(date);

// Historical ERP timestamps without offsets were entered as Cameroon local time.
export function parseBusinessTimestamp(value) {
  if (typeof value !== 'string') return new Date(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(value + 'T00:00:00+01:00');
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) return new Date(value);
  const timestamp = value.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
  return new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp : timestamp + '+01:00');
}
