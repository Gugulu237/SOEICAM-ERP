import React from 'react';
import { ChevronRight } from 'lucide-react';
import { ui,getLocale } from '@/lib/i18n';
import { businessDate } from '@/lib/business-date';
import { useWorkspaceAccess } from './WorkspaceAccess';
import { useNavigate } from '@/lib/router';
import {useDashboardIdentity} from './DashboardIdentity';

export function StaffDate({date,force=false}) {
  const {centralHero}=useDashboardIdentity();
  if(centralHero&&!force)return null;
  const value=date||businessDate();
  return <p className="text-xs text-muted-foreground">{new Date(value+'T12:00:00Z').toLocaleDateString(getLocale(),{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</p>;
}
export function StaffWelcome({date,force=false}) {
  const {roleName,employeeName,centralHero}=useDashboardIdentity();
  if(centralHero&&!force)return null;
  return <div data-staff-welcome className="min-w-0 sm:hidden"><StaffDate date={date} force/><h1 className="mt-0.5 break-words text-2xl font-bold leading-tight">{employeeName?ui('Hello, {0}',employeeName):ui('Employee dashboard')}</h1><p className="mt-1 text-sm font-semibold text-primary">{ui(roleName||'Employee')}</p></div>;
}
export function StaffMetrics({metrics,ready=true,columns=2,grouped=false}) {
  const visible=metrics.filter(Boolean);
  if(!visible.length)return null;
  return <section data-staff-metrics className={'grid grid-cols-2 '+(columns===3?'min-[390px]:grid-cols-3 ':'')+(grouped?'gap-x-3 gap-y-2 rounded-xl border bg-white p-3':'gap-2')}>
    {visible.map(metric=><div key={metric.label} className={grouped?'min-w-0':'min-w-0 rounded-xl border bg-white px-3 py-2'}>
      <p className="text-xs leading-4 text-muted-foreground">{ui(metric.label)}</p>
      <p className={'mt-0.5 break-words text-lg font-bold leading-tight tabular-nums '+(ready&&metric.warning&&metric.value?'text-amber-800':'text-foreground')}>{ready?metric.value:'-'}</p>
      {metric.note&&<p className="mt-1 text-xs leading-4 text-muted-foreground">{ui(metric.note)}</p>}
    </div>)}
  </section>;
}
export function StaffSection({title,action,children}) {
  return <section className="space-y-2"><div className="flex flex-wrap items-center justify-between gap-x-2"><h2 className="text-base font-semibold text-foreground">{ui(title)}</h2>{action}</div>{children}</section>;
}
export function StaffModules({actions,preview=false,onSelect}) {
  const {canOpen}=useWorkspaceAccess(),navigate=useNavigate();
  return <div className="grid grid-cols-2 gap-2">{actions.filter(action=>!action.path||canOpen(action.path)).map(({key,title,path,icon:Icon,disabled})=><button type="button" key={key||path||title} disabled={preview||disabled} onClick={()=>onSelect?onSelect(key):navigate(path)} className="flex min-h-12 min-w-0 items-center gap-2 rounded-xl border bg-white px-2.5 py-2 text-left text-sm font-semibold focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"><Icon size={18} aria-hidden="true" className="shrink-0 text-primary"/><span className="min-w-0 break-words">{ui(title)}</span></button>)}</div>;
}
export function StaffRow({title,detail,value,onClick,disabled=false,framed=true,children}) {
  const Tag=onClick?'button':'div';
  return <Tag type={onClick?'button':undefined} disabled={onClick?disabled:undefined} onClick={onClick} className={"flex min-h-16 w-full min-w-0 items-center gap-3 p-3 text-left disabled:opacity-60"+(framed?" rounded-[22px] border bg-white":"")}><span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{title}</span>{detail&&<span className="mt-1 block break-words text-xs leading-4 text-muted-foreground">{detail}</span>}{children}</span>{value!=null&&<span className="max-w-[35%] break-words text-right text-xs font-bold tabular-nums">{value}</span>}{onClick&&<ChevronRight size={16} className="shrink-0 text-muted-foreground"/>}</Tag>;
}
