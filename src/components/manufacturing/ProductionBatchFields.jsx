import React from 'react';
import { Input } from '@/components/ui/input';
import { ui } from '@/lib/i18n';
import { formatDate } from '@/lib/formatters';
import { batchExpiryDate } from '@/lib/production-batch';

const displayDate = date => date ? formatDate(date + 'T12:00:00') : '—';

export default function ProductionBatchFields({
  number, date, expiry = batchExpiryDate(date), onNumber, onDate,
  disabled = false, maxDate, dateLabel = 'Production date', pendingNumber = false, requireNumber = false,
}) {
  return <div className="grid gap-3 sm:grid-cols-3">
    <div className="min-w-0">
      {onNumber ? <label className="block text-sm font-medium">{ui('Printed batch number')}
        <Input aria-label={ui('Printed batch number')} required={requireNumber} autoCapitalize="none" maxLength={80} value={number || ''} autoComplete="off" spellCheck={false}
          placeholder={ui(requireNumber ? 'As printed on the products' : 'Assigned automatically if blank')} disabled={disabled} onChange={event => onNumber(event.target.value)} className="mt-1 w-full"/>
      </label> : <><p className="text-xs text-muted-foreground">{ui('Batch number')}</p>
        <p className="mt-1 break-words font-medium">{number || (pendingNumber ? ui('Assigned automatically when saved') : '—')}</p></>}
    </div>
    <div>
      {onDate ? <label className="block text-sm font-medium">{ui('Production date')}
        <Input type="date" aria-label={ui(dateLabel)} max={maxDate} value={date || ''} disabled={disabled}
          onChange={event => onDate(event.target.value)} className="mt-1 w-full"/>
      </label> : <><p className="text-xs text-muted-foreground">{ui('Production date')}</p>
        <time className="mt-1 block font-medium" dateTime={date}>{displayDate(date)}</time></>}
    </div>
    <div>
      <p className="text-xs text-muted-foreground">{ui('Batch expiry date')}</p>
      <time className="mt-1 block font-medium" dateTime={expiry}>{displayDate(expiry)}</time>
      {onDate && expiry && expiry === batchExpiryDate(date) &&
        <p className="mt-1 text-xs text-muted-foreground">{ui('30 days after production')}</p>}
    </div>
  </div>;
}
