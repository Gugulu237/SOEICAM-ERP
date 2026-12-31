import React from 'react';
import {ui} from '@/lib/i18n';

export default function StockBrowseSections({sections,children}){
  return <div className="space-y-5">{sections.map(section=><div key={section.key} className="space-y-2">
    {section.label&&<h2 className="flex flex-wrap items-baseline gap-x-2 border-b pb-1.5 text-sm font-semibold text-foreground">
      {ui(section.label)}{' '}{section.size!==null&&<span className="text-muted-foreground">{section.size||ui('Size not assigned')}</span>}
    </h2>}
    {children(section)}
  </div>)}</div>;
}
