import React from 'react';
import {ui} from '@/lib/i18n';

export default function CustomerInputError({issue,field}) {
  if(issue?.field!==field)return null;
  return <span id={'customer-error-'+field} role="alert" className="mt-1 block text-xs font-medium text-red-700">{ui(issue.message)}</span>;
}

export function issueAttributes(issue,field) {
  return {name:field,...(issue?.field===field && {'aria-invalid':true,'aria-describedby':'customer-error-'+field})};
}
