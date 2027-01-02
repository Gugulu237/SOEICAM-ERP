
/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React from 'react';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import ManagerReceivables from './ManagerReceivables';
import MobileManagerHome from './MobileManagerHome';
import dynamic from 'next/dynamic';
import { useSearchParams } from '@/lib/router';
import { BriefcaseBusiness, CheckSquare, Users, Store, ArrowUpRight, BookOpen, Contact } from 'lucide-react';
import { APP_MODULES } from '@/lib/appModules';
import ManagementQuickReports from './ManagementQuickReports';
import { useWorkspaceAccess } from './WorkspaceAccess';
import { formatXAF, formatAccountingXAF, formatDate } from '@/lib/formatters';
import {dashboardSalesPath} from '@/lib/dashboard-sales';
import { managerSnapshot, cashierSnapshot, productionSnapshot } from '@/lib/staff-dashboard';
import { WorkspaceHero, WorkspaceButton, WorkspaceMetrics, WorkspaceActions, WorkspacePanel, WorkspaceQueue, ProductRange } from './WorkspaceParts';

const Approvals = dynamic(() => import('@/views/Approvals'), { ssr: false });

export default function ManagerHome({ data, loading, preview, onRefresh }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const phone = usePhoneLayout();
  const {can}=useWorkspaceAccess();
  const [params, setParams] = useSearchParams();
  const section = ['approvals','quick-reports'].includes(params.get('section')) ? params.get('section') : 'overview';
  const selectSection = value => setParams(current => {
    if (value !== 'overview') current.set('section', value);
    else current.delete('section');
    return current;
  });
  const source = data || {}, summary = managerSnapshot(source), cash = cashierSnapshot(source), production = productionSnapshot(source), ready = !!data?.date && !loading;
  const sourcePath=(tab,from)=>ready?dashboardSalesPath(tab,from,source.date):undefined;
  const monthStart=source.monthStart||(source.date||'').slice(0,8)+'01';
  const balanceDate=ready?ui('Current balances as of {0}',formatDate(source.date)):'';
  const maximum = Math.max(1, ...summary.trend.map(day => day.value));
  const queues = (source.approvalQueues || []).filter(q => q.count > 0);
  if (phone && section === 'overview') return <MobileManagerHome data={data} loading={loading} preview={preview}/>;
  return <div className="space-y-6">
    <nav aria-label={ui("General Manager dashboard sections")} className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
      {[['overview', 'Overview'], ['approvals', 'Approvals'], ['quick-reports', 'Quick reports']].map(([value, label]) => <button key={value} type="button" aria-current={section === value ? 'page' : undefined} onClick={() => selectSection(value)} className={'rounded-lg px-4 py-2 text-sm font-semibold ' + (section === value ? 'bg-primary text-primary-foreground' : 'bg-white text-slate-700 hover:bg-sky-50')}>{ui(label)}</button>)}
    </nav>
    {section === 'approvals' ? <Approvals embedded preview={preview} onDecision={onRefresh} /> : section === 'quick-reports' ? <ManagementQuickReports preview={preview}/> : <>
    <WorkspaceHero eyebrow="General Manager" title={ui('Management overview')} description={ready ? ui('As of {0}', formatDate(source.date)) : undefined} icon={BriefcaseBusiness}>
      <WorkspaceButton path="/sales/new" preview={preview}>{ui("Record sale")}<ArrowUpRight size={17} className="ml-3" /></WorkspaceButton><WorkspaceButton path="/reports" preview={preview} variant="outline">{ui("Open company reports")}</WorkspaceButton>
      <WorkspaceButton path="/manufacturing?section=assembly-history" preview={preview} variant="outline">{ui("Assembly history")}</WorkspaceButton>
    </WorkspaceHero>
    <WorkspaceMetrics ready={ready} preview={preview} metrics={[
      { label: 'Invoiced sales today', value: formatAccountingXAF(summary.today), note: ui('Posted sales including tax; drafts excluded'), path:sourcePath('invoices',source.date) },
      { label: 'Invoiced sales this month', value: formatAccountingXAF(summary.month), note: ui('Posted invoices including tax'), path:sourcePath('invoices',monthStart) },
      { label: 'Field supplies today', value: formatAccountingXAF(summary.fieldSalesToday), note: ui('Posted Commercial supplies including tax'), path:can('commercial')&&sourcePath('field',source.date) },
      { label: 'Field supplies this month', value: formatAccountingXAF(summary.fieldSalesMonth), note: ui('Posted separately from invoice sales'), path:can('commercial')&&sourcePath('field',monthStart) },
      { label: 'Company treasury', value: formatAccountingXAF(cash.balance), note:ui('Current active account balances'), path:'/accounting/treasury?view=active-accounts' },
      { label: 'Outstanding invoice balances', value: formatAccountingXAF(summary.receivables), note:balanceDate, path:'/accounting/receivables?balance=open&dueAsOf='+source.date },
    ].map(metric => ({...metric,label:ui(metric.label)}))} />
    <WorkspaceActions preview={preview} actions={[
      { title: 'Customer directory', detail: 'Branches and account balances', path: '/customers?view=list', icon: Contact, color: 'bg-green-50 text-green-800' },
      { title: 'Journal Entries', detail: 'Find an entry or review its posting', path: '/accounting?tab=journals', icon: BookOpen, color: 'bg-sky-50 text-sky-800' },
      { title: 'Approval inbox', detail: 'Purchases, production and payments', path: '/?section=approvals', icon: CheckSquare, color: 'bg-sky-50 text-sky-800' },
      { title: 'Employee dashboard', detail: 'Staff, roles and workspace previews', path: '/team-workspaces?section=people', icon: Users, color: 'bg-blue-50 text-blue-700' },
      { title: 'Outlet reports', detail: 'Daily Hotesse sales, stock and assignments', path: '/outlet-reports', icon: Store, color: 'bg-cyan-50 text-cyan-700' },
    ].map(action=>({...action,title:ui(action.title),detail:ui(action.detail)}))} />
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5"><ManagerReceivables summary={summary} date={source.date} ready={ready} preview={preview}/>
        <WorkspacePanel title={ui("Decisions waiting")} subtitle={ready ? summary.approvalCount + ' items in operational approval queues' : ui("Your decision queues will appear when data loads.")}><WorkspaceQueue preview={preview} empty={ready ? 'No pending items in these approval queues.' : 'Waiting for workspace data.'} rows={queues.map(q => ({ id: q.key, title: q.title, value: q.count, path: q.path }))} /></WorkspacePanel>
        <WorkspacePanel title={ui("Invoiced sales over 7 days")} subtitle={ui("Tax-inclusive posted invoices, by invoice date. This is sales value, not cash received.")}>
          {!ready ? <p className="py-8 text-sm text-slate-500">{ui("Waiting for sales data.")}</p> : <div className="flex h-48 items-end gap-2 pt-5 sm:gap-4">{summary.trend.map(day => <div key={day.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2"><span className="sr-only">{day.date}: {formatXAF(day.value)}</span><div title={day.date + ': ' + formatXAF(day.value)} className="w-full max-w-12 rounded-t-lg bg-[#0089CF]" style={{ height: day.value > 0 ? Math.max(3, day.value / maximum * 100) + '%' : '2px' }} /><span className="text-[10px] text-slate-500">{day.date.slice(5)}</span></div>)}</div>}
        </WorkspacePanel>
      </div>
      <aside className="space-y-5"><WorkspacePanel title={ui("Open operations")}><WorkspaceQueue preview={preview} empty="No operations to display." rows={[
        { id: 'production', title: 'Batches in progress', value: ready ? production.running.length : '—', path: '/manufacturing' },
        { id: 'qc', title: 'Batches awaiting QC', value: ready ? production.awaitingQC.length : '—', path: '/manufacturing?section=quality' },
        { id: 'dispatch', title: 'Runs on the road', value: ready ? (source.dispatches || []).filter(d => d.status === 'in_transit').length : '-', path: '/distribution?tab=deliveries' },
        { id: 'handovers', title: 'Cash handovers to check', value: ready ? cash.handovers.length : '-', path: '/cashier?section=handovers' },
        { id: 'expiry', title: 'Expired / expiring lots', value: ready ? production.expired.length + production.expiring.length : '—', path: '/manufacturing?section=quality&quality=expiry' },
      ]} /></WorkspacePanel>
        <WorkspacePanel title={ui("Field team follow-up")}><WorkspaceQueue preview={preview} empty="No field checks to display." rows={[
          { id: 'customers', title: 'Customers to verify', value: ready ? source.pendingAcquisitions || 0 : '-', path: '/commercial?section=review' },
          { id: 'visits', title: ui('Daily sales awaiting confirmation'), value: ready ? source.pendingOutletReports || 0 : '—', path: '/outlet-reports?tab=reports&review=pending' },
        ]} /><WorkspaceButton path="/reports" preview={preview} variant="outline">{ui("Open company reports")}</WorkspaceButton></WorkspacePanel>
      </aside>
    </div>
    <section className="rounded-2xl border bg-white p-5"><details><summary className="cursor-pointer text-sm font-semibold text-slate-900">{ui("All ERP modules · Full administrator access")}</summary><p className="my-3 text-xs leading-5 text-slate-500">{ui("Open any department, manage staff roles and review each employee dashboard from one place.")}</p><WorkspaceActions preview={preview} actions={APP_MODULES.filter(module => module.key !== "approvals" && module.key !== "driver" && module.key !== "commercial_workspace").map(module => ({ title: module.label, detail: module.description, path: module.path, icon: module.icon, color: module.color }))} /></details></section>
    <ProductRange products={source.products} />
    </>}
  </div>;
}
