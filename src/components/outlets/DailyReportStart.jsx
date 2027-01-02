import React from 'react';
import {ChevronDown, ClipboardCheck} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {ui} from '@/lib/i18n';
import {outletName, reportStatusLabel} from '@/lib/outlet-report-labels';

function actionLabel({location, report}) {
  const label = report?.status === 'draft' ? 'Continue draft at {0}'
    : report?.status === 'returned' ? 'Revise report at {0}' : 'Record today’s sales at {0}';
  return ui(label, outletName(location));
}

export default function DailyReportStart({choices, loading, onChoose}) {
  if (loading) return <Button disabled className="min-h-12 w-full">{ui('Loading your points of sale...')}</Button>;
  if (!choices.length) return <p className="text-sm text-muted-foreground">{ui('No daily reports to complete today.')}</p>;
  if (choices.length === 1) {
    return <Button type="button" className="min-h-12 w-full gap-2 whitespace-normal [overflow-wrap:anywhere]" onClick={()=>onChoose(choices[0])}>
      <ClipboardCheck size={18} aria-hidden="true"/>{actionLabel(choices[0])}
    </Button>;
  }
  return <details className="group w-full overflow-hidden rounded-xl border bg-white">
    <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground [&::-webkit-details-marker]:hidden">
      <ClipboardCheck size={18} aria-hidden="true" className="shrink-0"/>
      <span className="min-w-0 flex-1">{ui('Choose a branch to report sales')}</span>
      <ChevronDown size={18} aria-hidden="true" className="shrink-0 group-open:rotate-180"/>
    </summary>
    <div className="divide-y">{choices.map(choice=><Button key={choice.location.id} type="button" variant="ghost" aria-label={actionLabel(choice)} className="min-h-12 w-full flex-wrap justify-between gap-x-3 gap-y-1 whitespace-normal rounded-none px-3 text-left" onClick={()=>onChoose(choice)}>
      <span className="min-w-0 break-words">{outletName(choice.location)}</span>
      {choice.report&&<span className="text-xs font-normal text-muted-foreground">{ui(reportStatusLabel(choice.report.status))}</span>}
    </Button>)}</div>
  </details>;
}
