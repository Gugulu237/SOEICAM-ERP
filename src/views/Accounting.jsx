import React from 'react';
import {ChevronDown, Plus} from 'lucide-react';
import {ui} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {Link, Navigate, useNavigate, useSearchParams} from '@/lib/router';
import {businessDate} from '@/lib/business-date';
import {accountingPeriodRange} from '@/lib/accounting-period';
import {datedAccountingPath} from '@/lib/accounting-review-path';
import {canOpenFieldPath} from '@/lib/permissions';
import {permitsWorkspace} from '@/lib/workspace-navigation';
import {canRecordAccountantStock} from '@/lib/accountant-stock-access';
import {canAdjustInventory} from '@/lib/inventory-adjustment-access';
import PageHeader from '@/components/shared/PageHeader';
import {Button} from '@/components/ui/button';
import {DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem} from '@/components/ui/dropdown-menu';
import MobileAccountingHome from '@/components/accounting/mobile/MobileAccountingHome';
import MobileAccountingRegisterShell from '@/components/accounting/mobile/MobileAccountingRegisterShell';
import AccountingPanelBoundary from '@/components/accounting/AccountingPanelBoundary';
import ChartOfAccountsManager from '@/components/accounting/ChartOfAccountsManager';
import JournalRegister from '@/components/accounting/JournalRegister';
import PaymentRegister from '@/components/accounting/PaymentRegister';
import PeriodsManager from '@/components/accounting/PeriodsManager';
import PostingRulesManager from '@/components/accounting/PostingRulesManager';

const registerNames = {accounts:'Chart of Accounts', journals:'Journal Entries', payments:'Payments', periods:'Periods', rules:'Posting Rules'};

export default function Accounting() {
  useLocaleRender();
  const navigate = useNavigate();
  const phone = usePhoneLayout();
  const [params] = useSearchParams();
  const {role, principalRole, employee, allowedModules, loading} = useCurrentUser();
  if (loading || !role) return <p role="status">{ui('Loading...')}</p>;
  if (role === 'cashier') return <Navigate to="/cashier" replace/>;
  const canOpen = path => permitsWorkspace(path,allowedModules) && canOpenFieldPath(role,path,allowedModules,employee);
  if (!canOpen('/accounting')) return <Navigate to="/" replace/>;

  const canManage = role === 'admin';
  const principal = principalRole || role;
  const canReturn = canRecordAccountantStock(principal,employee,allowedModules);
  const canAdjust = canAdjustInventory(principal,employee,allowedModules);
  const canAudit = principalRole === 'admin' && canOpen('/accounting/audit-review');
  const period = accountingPeriodRange({mode:'custom', from:params.get('from'), to:params.get('to')}, {maxDate:businessDate()}) || {};
  const auditPath = datedAccountingPath('/accounting/audit-review',period);
  const fromAudit = canAudit && params.get('review') === 'audit';
  const registerPath = tab => datedAccountingPath('/accounting',period,{tab,review:fromAudit?'audit':undefined});
  const backPath = fromAudit ? auditPath : datedAccountingPath('/accounting',period);
  const backLabel = fromAudit ? 'Audit review' : 'Accounting overview';

  const registerKeys = canManage ? Object.keys(registerNames) : ['accounts','journals'];
  const explicitTab = registerKeys.includes(params.get('tab')) ? params.get('tab') : null;
  const tab = explicitTab || 'accounts';
  if (phone && !explicitTab) return <MobileAccountingHome/>;

  const cash = canManage ? [
    ['Treasury','/accounting/treasury'], ['Receivables',datedAccountingPath('/accounting/receivables',period)],
    ['Payables',datedAccountingPath('/accounting/payables',period)], ['Expenses','/expenses'],
    ['Recurring expenses','/accounting/recurring-expenses'],
  ] : [];
  const reports = [
    ['Financial Statements',datedAccountingPath('/accounting/statements',period)],
    ['Cash Flow & History',datedAccountingPath('/accounting/cash-flow',period)],
    ['General Ledger',datedAccountingPath('/accounting/ledger',period)],
    ['Trial Balance',datedAccountingPath('/accounting/trial-balance',period)],
  ];
  const assets = [
    ...(canManage ? [['Fixed Assets','/accounting/assets'],['Inventory Audit & Adjustments','/accounting/inventory']] : []),
    ...(canAdjust ? [['Quantity adjustments','/accounting/inventory?view=adjustments']] : []),
    ...(canReturn ? [['Expired returns & dégustations','/accounting/recovery']] : []),
    ...(canManage ? [['Opening balances','/accounting/opening-position']] : []),
  ];
  const groups = [['Cash & settlements',cash],['Financial reports',reports],['Assets & controls',assets]]
    .map(([label,links]) => [label,links.filter(([,path]) => canOpen(path))])
    .filter(([,links]) => links.length);
  const actions = (canManage ? [
    ['New Journal','/accounting/journals/new'], ['Confirm Customer Receipt','/accounting/payments/new'],
  ] : [['Request an operating expense','/expenses']]).filter(([,path]) => canOpen(path));

  let content;
  switch (tab) {
    case 'accounts': content = <ChartOfAccountsManager/>; break;
    case 'journals': content = <AccountingPanelBoundary><JournalRegister readOnly={!canManage}/></AccountingPanelBoundary>; break;
    case 'payments': content = <PaymentRegister/>; break;
    case 'periods': content = <PeriodsManager/>; break;
    case 'rules': content = <PostingRulesManager/>; break;
  }

  if (phone) {
    const shortcuts = canManage
      ? assets.filter(([label])=>['Quantity adjustments','Opening balances'].includes(label))
      : reports.filter(([label])=>label==='Financial Statements');
    const tools = [
      [backLabel,backPath],
      ...registerKeys.filter(key=>key!==tab).map(key=>[registerNames[key],registerPath(key)]),
      ...actions,
      ...shortcuts.filter(([,path])=>canOpen(path)),
    ];
    return <MobileAccountingRegisterShell title={registerNames[tab]} subtitle={tab==='accounts'?'Accounts and hierarchy':undefined}
      onBack={()=>navigate(backPath)} tools={tools.map(([label,path])=>({label,open:()=>navigate(path)}))}>
      {content}
    </MobileAccountingRegisterShell>;
  }

  return <main className="min-w-0 space-y-4">
    <PageHeader title={ui('Accounting')}
      subtitle={ui(canManage ? 'Accounts, transactions and financial reporting' : 'Management financial reports and expense requests')}
      back={explicitTab ? {onClick:()=>navigate(backPath),label:ui(backLabel)} : undefined}
      actions={actions.map(([label,path],index)=><Button key={path} variant={index===0?'default':'outline'} onClick={()=>navigate(path)}>
        {canManage && <Plus size={16} aria-hidden="true"/>}{ui(label)}
      </Button>)}/>
    <nav aria-label={ui('Accounting workspaces')} className="flex flex-wrap items-center gap-2">
      {groups.map(([label,links])=><DropdownMenu key={label}>
        <DropdownMenuTrigger asChild><Button variant="outline">{ui(label)}<ChevronDown size={15} aria-hidden="true"/></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="start">{links.map(([name,path])=><DropdownMenuItem key={path} asChild>
          <Link to={path}>{ui(name)}</Link>
        </DropdownMenuItem>)}</DropdownMenuContent>
      </DropdownMenu>)}
      {canAudit && !fromAudit && <Button variant="ghost" asChild><Link to={auditPath}>{ui('Audit review')}</Link></Button>}
    </nav>
    <nav aria-label={ui('Accounting registers')} className="flex flex-wrap gap-1 rounded-xl border bg-card p-1">
      {registerKeys.map(key=><Link key={key} to={registerPath(key)} aria-current={tab===key?'page':undefined}
        className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium hover:bg-muted aria-[current=page]:bg-muted aria-[current=page]:font-semibold">
        {ui(registerNames[key])}
      </Link>)}
    </nav>
    {content}
  </main>;
}
