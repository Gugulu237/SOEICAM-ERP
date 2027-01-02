import React from 'react';
import {ChevronDown} from 'lucide-react';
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
import AccountingReviewDirectory from '@/components/accounting/AccountingReviewDirectory';
import MobileAccountingHome from '@/components/accounting/mobile/MobileAccountingHome';
import MobileAccountingRegisterShell from '@/components/accounting/mobile/MobileAccountingRegisterShell';
import AccountingPanelBoundary from '@/components/accounting/AccountingPanelBoundary';
import ChartOfAccountsManager from '@/components/accounting/ChartOfAccountsManager';
import JournalRegister from '@/components/accounting/JournalRegister';
import PaymentRegister from '@/components/accounting/PaymentRegister';
import PeriodsManager from '@/components/accounting/PeriodsManager';
import PostingRulesManager from '@/components/accounting/PostingRulesManager';

const registerNames={accounts:'Chart of Accounts',journals:'Journal Entries',payments:'Payments',periods:'Periods',rules:'Posting Rules'};

export default function Accounting() {
  useLocaleRender();
  const navigate=useNavigate();
  const phone=usePhoneLayout();
  const [params,setParams]=useSearchParams();
  const {role,principalRole,employee,allowedModules,loading}=useCurrentUser();
  if(loading||!role)return <p role="status">{ui('Loading...')}</p>;
  if(role==='cashier')return <Navigate to="/cashier" replace/>;
  const canOpen=path=>permitsWorkspace(path,allowedModules)&&canOpenFieldPath(role,path,allowedModules,employee);
  if(!canOpen('/accounting'))return <Navigate to="/" replace/>;

  const canManage=role==='admin';
  const principal=principalRole||role;
  const canReturn=canRecordAccountantStock(principal,employee,allowedModules);
  const canAdjust=canAdjustInventory(principal,employee,allowedModules);
  const today=businessDate();
  const selectedPeriod=accountingPeriodRange({mode:'custom',from:params.get('from'),to:params.get('to')},{maxDate:today});
  const period=selectedPeriod||{from:today.slice(0,4)+'-01-01',to:today};
  // Standalone register links retain their own default date filters.
  const registerPath=tab=>selectedPeriod?datedAccountingPath('/accounting',selectedPeriod,{tab}):'/accounting?tab='+tab;
  const overviewPath=selectedPeriod?datedAccountingPath('/accounting',selectedPeriod):'/accounting';
  const registerKeys=canManage?Object.keys(registerNames):['accounts','journals'];
  const tab=registerKeys.includes(params.get('tab'))?params.get('tab'):null;
  const actions=(canManage?[
    ['New Journal','/accounting/journals/new'],
    ['Confirm Customer Receipt','/accounting/payments/new'],
  ]:[['Request an operating expense','/expenses']]).filter(([,path])=>canOpen(path));
  const actionMenu=actions.length>0&&<DropdownMenu><DropdownMenuTrigger asChild>
    <Button variant="outline">{ui('Accounting actions')}<ChevronDown size={15} aria-hidden="true" className="ml-1"/></Button>
  </DropdownMenuTrigger><DropdownMenuContent align="end">
    {actions.map(([label,path])=><DropdownMenuItem key={path} asChild><Link to={path}>{ui(label)}</Link></DropdownMenuItem>)}
  </DropdownMenuContent></DropdownMenu>;

  if(!tab){
    const directory=<AccountingReviewDirectory period={period} today={today} canOpen={canOpen} canManage={canManage}
      canReturn={canReturn} canAdjust={canAdjust} canChangeControls={canManage}
      onPeriodChange={next=>setParams(previous=>{
        previous.set('from',next.from);previous.set('to',next.to);return previous;
      },{replace:true,preventScrollReset:true})}/>;
    if(phone)return <MobileAccountingHome actions={actionMenu}>{directory}</MobileAccountingHome>;
    return <main className="min-w-0 space-y-4"><PageHeader title={ui('Accounting')} actions={actionMenu}/>{directory}</main>;
  }
  let content;
  switch(tab){
    case 'accounts': content=<ChartOfAccountsManager/>;break;
    case 'journals': content=<AccountingPanelBoundary><JournalRegister readOnly={!canManage}/></AccountingPanelBoundary>;break;
    case 'payments': content=<PaymentRegister/>;break;
    case 'periods': content=<PeriodsManager/>;break;
    case 'rules': content=<PostingRulesManager/>;break;
  }
  const goBack=()=>navigate(overviewPath);
  if(phone)return <MobileAccountingRegisterShell title={registerNames[tab]} onBack={goBack} tools={[
    {label:'Accounting overview',open:goBack},
    ...registerKeys.filter(key=>key!==tab).map(key=>({label:registerNames[key],open:()=>navigate(registerPath(key))})),
    ...actions.map(([label,path])=>({label,open:()=>navigate(path)})),
  ]}>{content}</MobileAccountingRegisterShell>;
  return <main className="min-w-0 space-y-4"><PageHeader title={ui(registerNames[tab])} back={{onClick:goBack,label:ui('Accounting')}} actions={actionMenu}/>
    <nav aria-label={ui('Accounting registers')} className="flex flex-wrap gap-1 rounded-xl border bg-white p-1">
      {registerKeys.map(key=><Link key={key} to={registerPath(key)} aria-current={tab===key?'page':undefined}
        className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium hover:bg-slate-50 aria-[current=page]:bg-slate-100 aria-[current=page]:font-semibold">{ui(registerNames[key])}</Link>)}
    </nav>{content}
  </main>;
}
