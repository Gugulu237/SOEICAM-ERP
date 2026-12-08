'use client';

import React from 'react';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {Button} from '@/components/ui/button';
import {businessDate} from '@/lib/business-date';
import {useLocaleRender} from '@/lib/localization';
import {promotionPeriodRange} from '@/lib/promotion-period';

export default function PromotionPeriodSelector({value,onChange}) {
  const fr = useLocaleRender() === 'fr', today = businessDate();
  const range = promotionPeriodRange(value,today);
  return <AccountingPeriodPicker {...range} maxDate={today}
    onChange={next=>onChange({...value,...next,preset:'custom'})}>
    {[['today','Today',"Aujourd’hui"],['week','This week','Cette semaine'],['quarter','This quarter','Ce trimestre']].map(([preset,en,french])=>
      <Button key={preset} type="button" variant="ghost" onClick={()=>onChange({...value,preset})}>{fr?french:en}</Button>)}
  </AccountingPeriodPicker>;
}
