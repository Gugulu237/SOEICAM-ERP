import CashierActivityHistory from './CashierActivityHistory';
import CashMovementList,{cashMovementSearchText} from './CashMovementList';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {permitsWorkspace} from '@/lib/workspace-navigation';
import MobileCashDeskHome from './MobileCashDeskHome';
import HelpNotice from '@/components/shared/HelpNotice';
import {useMenuBack} from '@/hooks/useMenuBack';

/* localized-messages */
import { uiMessage } from '@/lib/i18n';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useEffect, useRef, useState } from 'react';
import PageHeader from '@/components/shared/PageHeader';
import { Banknote, ArrowRightLeft, ArrowUpRight, BookOpen, CheckCircle2, RefreshCw, Wallet, Receipt, FileText, PenLine } from 'lucide-react';
import { invokeFieldOps, errorMessage } from '@/lib/field-ops';
import { businessDate } from '@/lib/business-date';
import { formatXAF, formatDate, formatNumber } from '@/lib/formatters';
import { Link, useNavigate, useSearchParams } from '@/lib/router';
import { cashierSection } from '@/lib/cashier-navigation';
import { isSmallOperatingAccount, smallOperatingExpenseIssue } from '@/lib/small-operating-expenses';
import CashHandoverPanel from './CashHandoverPanel';
import CashDepositorPicker from './CashDepositorPicker';
import {cashDepositors,receiptAllocations} from '@/lib/cashier-receipts';
import {customerReceiptAction} from '@/lib/customer-receipts';
const InvoiceWorkspace=React.lazy(()=>import('@/components/sales/InvoiceWorkspace'));
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import ReceiptField from './ReceiptField';
import SavingsDialog from './SavingsDialog';
import SavingsPanel, {SavingsRecord} from './SavingsPanel';
import { WorkspaceHero, WorkspaceMetrics, WorkspacePanel } from '@/components/home/WorkspaceParts';

const sum = (rows, field) => rows.reduce((n, row) => n + Number(row[field] || 0), 0);
const label = value => String(value || '').replaceAll('_', ' ');
const receiptAmount = value => formatNumber(value,Number.isInteger(value)?0:2);
const tabs = [['handovers','Receive payments',Banknote],['expenses','Petty cash',Receipt],['accounts','Savings history',Wallet],['activity','Cash account activity',BookOpen],['payments','Approved payments',ArrowUpRight],['invoices','Customer invoices',FileText],['cheques','Cheques & signatures',PenLine]];
const empty = 'No records in this section.';
const fieldClass = 'h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm';
function Status({ value }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
 return <span className="inline-block rounded-full bg-slate-100 px-2.5 py-1 text-xs capitalize text-slate-700">{ui(label(value))}</span>; }
function Field({ title, children }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
 return <label className="block space-y-1.5 text-sm font-medium text-slate-700"><span>{title}</span>{children}</label>; }
function Select({ value, onChange, options, placeholder = 'Select...' }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
 return <select className={fieldClass} value={value || ''} onChange={e => onChange(e.target.value)} required><option value="">{placeholder}</option>{options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select>; }
function Register({ columns, records, row, emptyText = empty }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
 return records.length ? <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b bg-slate-50 text-xs text-slate-500">{columns.map(c => <th key={c} className="px-3 py-3 font-medium">{c}</th>)}</tr></thead><tbody>{records.map(record => <tr key={record.id} className="border-b border-slate-100 last:border-0">{row(record).map((cell, i) => <td key={i} className="px-3 py-3 align-top">{cell}</td>)}</tr>)}</tbody></table></div> : <p className="py-6 text-sm text-slate-500">{ui(emptyText)}</p>; }

function exampleData(data) {
  return { ...data, pettyCashLimit: 50000, collections: [], orders: [], receipts: [], departments: [], expenseAccounts: [],
    cashCustomers: [{ id: 'example-cash-customer', customer_name: ui("Example supermarket"), document_number: 'SAMPLE-SALE-01', amount: 25000, received: 0, collector: ui("Example Commercial A"), status: 'held_by_commercial' }],
    invoices: [{ id: 'example-invoice', invoice_number: 'SAMPLE-INV-01', customer_name: ui("Example customer"), invoice_date: data.date, balance: 40000, available_amount: 40000, pending_amount: 0 }],
    customerBalances: [{ id: 'example-customer', business_name: ui("Example customer"), balance: 40000 }],
  };
}

export default function CashierWorkspace({ data, preview = false, afterPrimaryActions, renderHome }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
  const phone=usePhoneLayout();
  const {principalRole,allowedModules,fullAccessModules}=useCurrentUser();
  const {toast}=useToast(),[params,setParams]=useSearchParams(),navigate=useNavigate(),backToMenu=useMenuBack('/cashier',{currentWorkspace:true});
  const [date,setDate]=useState(businessDate),[localTab,setLocalTab]=useState('home');
  const tab=preview?localTab:cashierSection(params.get('section')||((params.get('commercial')||params.get('handover_view'))?'handovers':null));
  const setTab=value=>{if(preview)setLocalTab(value);else if(value==='cheques')navigate('/cashier?view=cheques');else setParams(new URLSearchParams(value==='home'?{}:{section:value}));};
  const [result,setResult]=useState(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0);
  const [dialog,setDialog]=useState(null),[localHistoryOpen,setLocalHistoryOpen]=useState(false);
  const historyOpen=preview?localHistoryOpen:params.get('handover_view')==='history'||!!params.get('commercial');
  const toggleHistory=()=>{if(preview)setLocalHistoryOpen(value=>!value);else setParams(q=>{if(historyOpen){q.delete('handover_view');q.delete('commercial');}else q.set('handover_view','history');return q;});};
  const flight=useRef(null),example=preview&&data?.isExample;
  useEffect(()=>{
    if(example||(preview&&!data))return;let active=true;
    const load=async()=>{
      let request=flight.current;
      if(request?.date!==date||!request.pending){request={date,pending:true,promise:invokeFieldOps({action:'cashierWorkspace',date})};flight.current=request;}
      setLoading(true);try{const response=await request.promise;if(active){setResult({date,value:response.data});setError('');}}catch(e){if(active)setError(errorMessage(e));}finally{request.pending=false;if(active)setLoading(false);}
    };
    load();const timer=setInterval(()=>{if(document.visibilityState==='visible')load();},30000);
    return()=>{active=false;clearInterval(timer);};
  },[date,reload,example,preview,data]);
  const source=example?exampleData(data):result?.date===date?result.value:null;
  const s=source||{},accounts=s.accounts||[],movements=s.movements||[],handovers=s.handovers||[],payments=s.payments||[],expenses=s.expenses||[];
  const canAct=!!source&&!preview,refresh=()=>setReload(n=>n+1);
  const open=(kind,document)=>{if(canAct)setDialog({kind,document,requestKey:crypto.randomUUID()});};
  const done=outcome=>{setDialog(null);refresh();toast({title:outcome?.customerReceipt?ui(outcome.payment?.status==='posted'?'Payment posted directly to treasury':'Payment ready to post'):outcome?.acknowledgementReference?ui('Cash received'):ui('Cash desk updated'),description:outcome?.payment?.treasury_account_name||outcome?.acknowledgementReference});};
  const floats=accounts.filter(a=>a.account_type==='petty_cash');
  const approved=payments.filter(p=>p.status==='approved'),approvedExpenses=expenses.filter(e=>e.status==='approved');
  const receipts=movements.filter(m=>m.transaction_type==='receipt'&&m.source!=='capital_injection');
  const savingsAccounts=s.savingsAccounts||[];
  const canTransfer=canAct&&savingsAccounts.length>=2;
  const canOpenJournal=!preview&&permitsWorkspace('/accounting',allowedModules)&&
    (principalRole==='admin'||fullAccessModules?.includes('accounting'));
  const composeTransfer=!preview&&tab==='accounts'&&params.get('compose')==='transfer';
  useEffect(()=>{
    if(!composeTransfer||!source)return;
    if(canTransfer)setDialog({kind:'savings',requestKey:crypto.randomUUID()});
    setParams(q=>{q.delete('compose');return q;},{replace:true});
  },[composeTransfer,source,canTransfer,setParams]);
  const savingsMovements=s.savingsMovements||movements.filter(m=>m.transaction_type==='transfer_out'&&m.source==='daily_savings');
  const savingsDone=transaction=>{
    setDialog({kind:'savings-posted',document:transaction});
    if(transaction.transaction_date)setDate(transaction.transaction_date);
    refresh();
  };
  const pendingDeposits=cashDepositors(s);
  const compactHistory=phone&&['accounts','activity'].includes(tab);
  const sectionTitle=ui(tabs.find(([key])=>key===tab)?.[1]||'Cashier');
  const sectionHeading=<PageHeader title={sectionTitle} back={{onClick:()=>preview?setLocalTab('home'):backToMenu(),label:ui('Cashier menu')}}/>;
  const movementHistory=<CashierActivityHistory key={date} register="movements" date={date} refreshKey={reload} preview={preview} fallback={movements} searchText={cashMovementSearchText}>
    {history=><CashMovementList rows={history} canOpenJournal={canOpenJournal}/>}
  </CashierActivityHistory>;
  return <div className="min-w-0 space-y-4">
    {tab==='home'&&renderHome?renderHome({source:{...s,date},ready:!!source,canAct,canTransfer,open,setTab,afterPrimaryActions,refresh,loading,error,onDate:setDate}):tab==='home'&&phone?<MobileCashDeskHome source={s} canOpenJournal={canOpenJournal} ready={!!source} canAct={canAct} canTransfer={canTransfer} date={date} onDate={setDate} loading={loading} error={error} open={open} setTab={setTab} refresh={refresh} pendingDeposits={pendingDeposits} afterPrimaryActions={afterPrimaryActions} renderReceipt={item=><CashActionDialog key={[item.id,item.document.expected_amount,item.document.received_amount].join(':')} kind={item.kind} document={item.document} source={s} embedded readOnly={!canAct||item.blocked} onDone={done}/>} />:<>
    {compactHistory?sectionHeading:<WorkspaceHero help eyebrow="Cashier workspace" title={ui('Cashier')} description={ui('Receive daily cash, manage petty cash, record savings and release approved payments.')} icon={Banknote} color="emerald">
      <Button disabled={!canAct} onClick={()=>open('receive')}><Banknote size={17} className="mr-2"/>{ui('Receive cash')}</Button>
      <Button variant="outline" disabled={!canAct} onClick={()=>open('petty')}><ArrowUpRight size={17} className="mr-2"/>{ui('Petty cash')}</Button>
      {tab==='home'&&<Button variant="outline" disabled={!canTransfer} onClick={()=>open('savings')}><ArrowRightLeft size={17} className="mr-2"/>{ui('Record a transfer')}</Button>}
    </WorkspaceHero>}
    {!preview && tab === 'home' && afterPrimaryActions}
    {preview&&<p className="text-xs text-slate-500">{ui('Read-only preview of the company cash desk.')} <Link className="underline" to="/cashier">{ui('Open live cash desk')}</Link></p>}
    <div className="flex flex-wrap items-end justify-between gap-3"><Field title={ui('Cash activity date')}><Input type="date" max={businessDate()} value={date} onChange={e=>{if(e.target.value)setDate(e.target.value);}} disabled={example}/></Field><div className="flex items-center gap-2"><HelpNotice title={ui('Cash activity date')}><p>{ui('Open balances and pending work cover all dates. Activity refreshes every 30 seconds.')}</p></HelpNotice><Button variant="outline" onClick={refresh} disabled={loading||example} aria-label={ui('Refresh cash desk')}><RefreshCw size={17} className={loading?'animate-spin':''}/></Button></div></div>
    {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{uiMessage(error)}</p>}
    {!source&&<p role="status" className="py-6 text-sm text-slate-500">{ui('Loading cash accounts and customer balances...')}</p>}
    {!compactHistory&&<WorkspaceMetrics ready={!!source} metrics={[
      {label:ui('Cash received'),value:formatXAF(sum(receipts,'amount'))},
      {label:ui('Petty cash available'),value:formatXAF(sum(floats,'balance'))},
      {label:ui('Approved payments'),value:approved.length+approvedExpenses.length},
    ]}/>}
    {tab==='home'?<nav aria-label={ui('Cash desk sections')} className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3">
      {tabs.map(([key,title,Icon])=><button key={key} type="button" aria-label={ui('Open {0}',ui(title))} disabled={preview&&['invoices','cheques'].includes(key)} onClick={()=>setTab(key)} className="flex min-h-36 min-w-0 flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white px-3 py-5 text-center shadow-sm transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-44">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon size={26} strokeWidth={1.7} aria-hidden="true"/></span>
        <span className="break-words text-sm font-semibold text-slate-900">{ui(title)}</span>
      </button>)}
    </nav>:<div className="space-y-3">
      {!compactHistory&&sectionHeading}
      <section aria-label={sectionTitle}>
      {tab==='handovers'&&<div className="space-y-4"><WorkspacePanel help title={ui('Receive payments')} subtitle={ui('Choose who is depositing the cash. Recorded collections and customer invoices supply the amounts automatically.')}>
        <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm"><strong>{pendingDeposits.length}</strong> {ui('deposits or customer payments to receive')}</p><Button variant="outline" disabled={preview} onClick={()=>setTab('invoices')}>{ui('Customer invoices')}</Button></div>
        <h3 className="mb-2 mt-5 text-xs font-semibold text-slate-500">{ui('Recent cash receipts')}</h3>
        <CashMovementList rows={receipts.slice(0,5)} canOpenJournal={canOpenJournal} emptyText="No cash received on this date."/>
        <Button className="mt-3" variant="outline" onClick={toggleHistory} aria-expanded={historyOpen}>{historyOpen?ui('Hide receipt history'):ui('Receipt history & reconciliation')}</Button>
      </WorkspacePanel>{historyOpen&&<CashHandoverPanel handovers={handovers} dailyCash={s.dailyCash||[]} commercials={s.commercials||[]} date={date} collections={s.collections||[]} canAct={canAct} preview={preview} onReceive={h=>open('handover',h)} onResolve={h=>open('resolve',h)} onRefresh={refresh} refreshKey={reload}/>}</div>}
      {tab==='expenses'&&<WorkspacePanel help title={ui('Petty cash budget')} subtitle={ui('The balance is the funded float still available. The administrator sets float limits; small expenses consume the float and transfers replenish it.')}>
        <div className="mb-4 grid gap-3 sm:grid-cols-2">{floats.map(a=><div key={a.id} className="rounded-xl border p-3"><p className="text-sm font-medium">{a.name}</p><p className="mt-1 text-xl font-bold">{formatXAF(a.balance)}</p>{a.float_limit>0&&<><p className="mt-2 text-xs text-slate-500">{ui('Float target: {0}',formatXAF(a.float_limit))}</p><progress aria-label={ui('Available petty cash')} className="mt-2 h-2 w-full accent-green-700" value={Math.max(0,Math.min(Number(a.balance),Number(a.float_limit)))} max={Number(a.float_limit)}/></>}</div>)}</div>
        {!floats.length&&<p role="status" className="py-3 text-sm text-slate-500">{ui('An administrator must configure a petty cash float first.')}</p>}
        <div className="mb-4 flex flex-wrap gap-2"><Button disabled={!canAct||!floats.length} onClick={()=>open('petty')}>{ui('Petty cash')}</Button><Button variant="outline" disabled={!canAct||!floats.length||accounts.length<2} onClick={()=>open('replenish')}>{ui('Top up petty cash')}</Button></div>
        <CashierActivityHistory key={date} register="expenses" date={date} refreshKey={reload} preview={preview} fallback={expenses.filter(e=>e.status==='paid')}>{history=><Register records={history} columns={[ui('Date'),ui('Expense'),ui('Amount'),ui('Receipt')]} row={e=>[formatDate(e.paid_date||e.request_date),e.title,formatXAF(e.amount),<Button size="sm" variant="outline" disabled={!canAct} onClick={()=>open('attachment',e)}>{e.receipt_url?ui('View / replace receipt'):ui('File receipt')}</Button>]}/>}</CashierActivityHistory>
        <Link className="mt-4 inline-block text-xs underline" to="/expenses">{ui('Open larger expense requests')}</Link>
      </WorkspacePanel>}
      {tab==='accounts'&&<div className="space-y-4"><SavingsPanel accounts={savingsAccounts} records={savingsMovements} date={date} canAct={canAct} canOpenJournal={canOpenJournal} ready={!!source} open={open}/>
      <details className="rounded-xl border bg-white p-4"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{ui('Cash account activity')}</summary><div className="mt-4">{movementHistory}</div></details></div>}
      {tab==='activity'&&movementHistory}
      {tab==='payments'&&<WorkspacePanel help title={ui('Approved payments')} subtitle={ui('Only administrator-approved expenses and supplier payments can be released. Cheques retain the required signatures.')}>
        <div className="space-y-3">{approvedExpenses.map(e=><div key={e.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3"><div className="min-w-0"><p className="break-words text-sm font-semibold">{e.title}</p><p className="text-sm">{formatXAF(e.amount)}</p></div><Button size="sm" disabled={!canAct} onClick={()=>open('expense',e)}>{ui('Pay expense')}</Button></div>)}{approved.map(p=><div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3"><div className="min-w-0"><p className="break-words text-sm font-semibold">{p.party_name}</p><p className="text-xs text-slate-500">{p.payment_number}</p><p className="text-sm">{formatXAF(p.amount)}</p></div>{p.payment_method!=='cheque'&&p.po_id?<Button size="sm" disabled={!canAct} onClick={()=>open('release',p)}>{ui('Release payment')}</Button>:<Link className="text-sm underline" to="/cashier?view=cheques">{ui('Cheque desk')}</Link>}</div>)}</div>
        {!approved.length&&!approvedExpenses.length&&<p className="py-4 text-sm text-slate-500">{ui('No approved payments to release.')}</p>}
        <details className="mt-4 border-t pt-4"><summary className="cursor-pointer text-sm">{ui('Requests & payment history')}</summary><div className="mt-3 space-y-3">{!!s.orders?.length&&<Button variant="outline" disabled={!canAct} onClick={()=>open('request')}>{ui('Record purchase payment')}</Button>}<CashierActivityHistory key={date} register="payments" date={date} refreshKey={reload} preview={preview} fallback={payments.filter(p=>p.status!=='approved')}>{history=><Register records={history} columns={[ui('Date'),ui('Supplier'),ui('Amount'),ui('Status')]} row={p=>[formatDate(p.payment_date),p.party_name,formatXAF(p.amount),<Status value={p.status}/>]}/>}</CashierActivityHistory><Link className="inline-block text-xs underline" to="/cashier?view=cheques">{ui('Open cheque and signature desk')}</Link></div></details>
      </WorkspacePanel>}
      {tab==='invoices'&&<React.Suspense fallback={<p role="status">{ui('Loading invoices.')}</p>}><InvoiceWorkspace/></React.Suspense>}
      </section>
    </div>}
    </>}
    {dialog?.kind==='savings-posted'&&!preview?<Dialog open onOpenChange={value=>{if(!value)setDialog(null);}}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><CheckCircle2 size={20} className="shrink-0 text-primary" aria-hidden="true"/>{ui(dialog.document.source==='capital_injection'?'Capital deposit posted':'Transfer posted')}</DialogTitle></DialogHeader>
        <SavingsRecord row={dialog.document} canOpenJournal={canOpenJournal} showKind={false}/>
        <DialogFooter className="gap-2">
          {tab!=='accounts'&&<Button variant="outline" onClick={()=>{setDialog(null);setTab('accounts');}}>{ui('Savings history')}</Button>}
          <Button variant="outline" onClick={()=>setDialog(null)}>{ui('Done')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>:dialog&&canAct&&(['savings','capital'].includes(dialog.kind)?<SavingsDialog key={dialog.requestKey} kind={dialog.kind} requestKey={dialog.requestKey} activityDate={date} accounts={savingsAccounts} onClose={()=>setDialog(null)} onDone={savingsDone}/>:dialog.kind==='receive'?<CashDepositorPicker source={s} onClose={()=>setDialog(null)} onSelect={item=>setDialog({kind:item.kind,document:item.document,requestKey:crypto.randomUUID(),fromPicker:true})}/>:<CashActionDialog key={dialog.requestKey} {...dialog} source={s} onBack={dialog.fromPicker?()=>open('receive'):undefined} onClose={()=>setDialog(null)} onDone={done}/>)}
  </div>;
}

function ConfirmedReceiptDialog({document:receipt,onBack,onClose,onDone}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),flight=useRef(false);
 async function submit(event){
  event.preventDefault();
  if(flight.current)return;
  flight.current=true;setBusy(true);setError('');
  try{
   const result=await customerReceiptAction('postConfirmed',{paymentId:receipt.id});
   onDone({...result,customerReceipt:true});
  }catch(error){setError(errorMessage(error));}
  finally{flight.current=false;setBusy(false);}
 }
 return <Dialog open onOpenChange={value=>{if(!value&&!busy)onClose();}}><DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
  <DialogHeader><DialogTitle>{ui('Post confirmed payment')}</DialogTitle></DialogHeader>
  <form className="space-y-4" onSubmit={submit}>
   <div className="rounded-xl bg-slate-50 p-3 text-sm">
    <p className="font-semibold">{receipt.party_name} · {formatXAF(receipt.amount)}</p>
    <p className="mt-1 text-xs text-muted-foreground">{[receipt.payment_number,receipt.invoice_numbers].filter(Boolean).join(' · ')}</p>
   </div>
   <dl className="grid grid-cols-2 gap-3 text-sm">
    <div><dt className="text-muted-foreground">{ui('Receive into account')}</dt><dd className="font-medium">{receipt.treasury_account_name}</dd></div>
    <div><dt className="text-muted-foreground">{ui('Transaction date')}</dt><dd className="font-medium">{formatDate(receipt.payment_date)}</dd></div>
   </dl>
   {error&&<p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}
   <DialogFooter className="flex-wrap gap-2">
    {onBack&&<Button type="button" variant="outline" onClick={onBack} disabled={busy}>{ui('Choose another depositor')}</Button>}
    <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{ui('Cancel')}</Button>
    <Button type="submit" disabled={busy}>{ui(busy?'Saving...':'Post payment')}</Button>
   </DialogFooter>
  </form>
 </DialogContent></Dialog>;
}

export function CashActionDialog(props){
 return props.kind==='confirmed_receipt'?<ConfirmedReceiptDialog {...props}/>:<CashEntryDialog {...props}/>;
}

function CashEntryDialog({kind,document:doc,requestKey,source,onBack,onClose,onDone,embedded=false,readOnly=false}){
 const interfaceLanguage=useInterfaceLanguage();void interfaceLanguage;
 const handover=kind==='handover'||kind==='daily',expense=kind==='petty'||kind==='expense',transfer=['transfer','replenish'].includes(kind);
 const titles={attachment:'File expense receipt',resolve:'Resolve a received handover',transfer:'Transfer funds',replenish:'Top up petty cash',petty:'Petty cash',expense:'Pay approved expense',request:'Record purchase payment',release:'Release approved supplier payment',receipt:'Receive customer payment',handover:'Receive cash',daily:'Receive daily cash',staff_receipt:'Receive staff customer collection'};
 const [receiptOptions,setReceiptOptions]=useState(null),[receiptOptionsError,setReceiptOptionsError]=useState('');
 const invoiceReceipt=kind==='receipt',customerReceipt=invoiceReceipt||kind==='staff_receipt';
 const recordedDeposit=kind==='staff_receipt'||invoiceReceipt&&doc.payment_type==='cash';
 const accounts=customerReceipt?(receiptOptions?.cashAccounts||[]).filter(a=>invoiceReceipt||a.account_type==='cash'):(source.accounts||[]).filter(a=>a.gl_account_id&&(kind==='petty'?a.account_type==='petty_cash':kind==='replenish'?a.account_type!=='petty_cash':true));
 const destinations=(source.accounts||[]).filter(a=>a.gl_account_id&&(kind!=='replenish'||a.account_type==='petty_cash'));
 const [form,setForm]=useState({date:businessDate(),accountId:kind==='release'?doc.treasury_account_id:accounts.length===1?accounts[0].id:'',toAccountId:kind==='replenish'&&destinations.length===1?destinations[0].id:'',amount:doc?.available_amount??(handover?Math.max(0,Number(doc.expected_amount||0)-Number(doc.received_amount||0)):doc?.amount)??'',description:kind==='replenish'?ui('Petty cash top-up'):doc?.title||'',reference:'',payee:'',category:'other',departmentId:source.departments?.length===1?source.departments[0].id:'',expenseAccountId:doc?.expense_account_id||'',orderId:'',varianceReason:'',disputed:doc?.status==='disputed',receiptFileUri:doc?.receipt_url||''});
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),flight=useRef(false);
 useEffect(()=>{
  if(!customerReceipt||readOnly)return;
  let active=true;
  customerReceiptAction('depositOptions').then(options=>{
   if(!active)return;
   setReceiptOptions(options);
   const eligible=options.cashAccounts.filter(account=>invoiceReceipt||account.account_type==='cash');
   const defaultId=eligible.find(account=>account.id===options.defaultCashAccountId)?.id||(eligible.length===1?eligible[0].id:'');
   setForm(f=>({...f,accountId:f.accountId||defaultId}));
  }).catch(error=>{if(active)setReceiptOptionsError(errorMessage(error));});
  return ()=>{active=false;};
 },[customerReceipt,invoiceReceipt,readOnly]);
 const [retainedRequestKey]=useState(()=>requestKey||crypto.randomUUID());
 const remaining=handover?Math.max(0,Number(doc.expected_amount||0)-Number(doc.received_amount||0)):0;
 const variance=handover?Math.round((Number(form.amount||0)-remaining)*100)/100:0;
 const set=(key,value)=>setForm(f=>({...f,[key]:value}));
 const activeAccount=accounts.find(a=>a.id===form.accountId),receiptOnly=kind==='attachment',resolveOnly=kind==='resolve',fixedAmount=kind==='expense'||kind==='release'||kind==='staff_receipt';
 const pettyAccounts=(source.expenseAccounts||[]).filter(isSmallOperatingAccount);
 const pettyIssue=kind==='petty'?smallOperatingExpenseIssue({category:form.category,expenseAccount:(source.expenseAccounts||[]).find(a=>a.id===form.expenseAccountId),description:form.description,payee:form.payee}):'';
 const invoiceRows=kind==='receipt'?(doc.invoices||[doc]):[];
 let allocations=[];if(kind==='receipt'&&Number(form.amount)>0){try{allocations=receiptAllocations(invoiceRows,form.amount);}catch{/* Save reports the validation error. */}}
 const submit=async event=>{
  event.preventDefault();if(readOnly||flight.current)return;if(pettyIssue){setError(pettyIssue);return;}
  flight.current=true;setBusy(true);setError('');
  try{
   if(customerReceipt){
    const paymentDetails=invoiceReceipt?{customerId:doc.customer_id,allocations:receiptAllocations(invoiceRows,form.amount)}:{paymentId:doc.id};
    const result=await customerReceiptAction(invoiceReceipt?'confirm':'confirmCollection',{...paymentDetails,requestKey:retainedRequestKey,treasuryAccountId:form.accountId,date:form.date,amount:Number(form.amount),...(recordedDeposit?{}:{reference:form.reference}),...(invoiceReceipt&&form.description.trim()?{notes:form.description.trim()}:{})});
    onDone({...result,customerReceipt:true});
   }
   else{const actions={transfer:'cashierTransfer',replenish:'cashierTransfer',petty:'cashierPettyExpense',expense:'cashierPayExpense',request:'recordPurchasePayment',release:'cashierReleasePayment',handover:'confirmHandover',daily:'cashierReceiveDailyCash',attachment:'cashierAttachReceipt',resolve:'cashierResolveHandover'};
    const {data}=await invokeFieldOps({...form,amount:Number(form.amount),action:actions[kind],requestKey:retainedRequestKey,purpose:kind==='replenish'?'petty_cash_replenishment':undefined,expenseId:['expense','attachment'].includes(kind)?doc.id:undefined,paymentId:kind==='release'?doc.id:undefined,handoverId:['handover','resolve'].includes(kind)?doc.id:undefined,treasuryAccountId:form.accountId,receivedAmount:Number(form.amount),...(kind==='daily'?{collectionDate:doc.collection_date,commercialId:doc.commercial_id,collectionIds:doc.collection_ids,expectedAmount:doc.requestable}:{})});
    onDone(data);
   }
  }catch(e){setError(errorMessage(e));}finally{flight.current=false;setBusy(false);}
 };
 const cashHelp=<HelpNotice title={ui(titles[kind])}><p>{handover?ui("Confirm only the cash physically counted. Full receipt settles the agent's collections; a shortfall stays outstanding. Existing sales are not posted again."):kind==='petty'?ui('Small expenses are paid from the petty cash float up to the permitted limit. Payroll and planned expenses keep their approval workflows.'):transfer?ui('A transfer moves existing cash between accounts. It does not create revenue or an operating expense.'):ui('The saved document and account balances are checked again before payment.')}</p></HelpNotice>;
 const content=<>{!embedded&&<DialogHeader><DialogTitle>{ui(titles[kind])}</DialogTitle></DialogHeader>}
 <form onSubmit={submit} className="space-y-4"><fieldset disabled={busy||readOnly} className={"min-w-0 "+(embedded?"space-y-3 [&_input:not([type=checkbox])]:min-h-11 [&_select]:min-h-11 [&_label]:text-xs":"space-y-4")}>
 {embedded&&handover&&<div className="grid grid-cols-[1fr_1.35fr_1fr] gap-1.5 min-[360px]:grid-cols-3 min-[360px]:gap-2"><div className="min-w-0 rounded-lg bg-secondary p-1.5 min-[360px]:p-2"><p className="text-[11px] text-muted-foreground">{ui('Expected')}</p><strong className="mt-1 block break-words text-xs tabular-nums min-[360px]:text-sm">{receiptAmount(remaining)}</strong></div><label className="min-w-0 rounded-lg border bg-white p-1.5 min-[360px]:p-2"><span className="text-[11px] text-muted-foreground">{ui('Received')}</span><Input aria-label={ui('Amount (XAF)')} className="mt-1 h-9 min-w-0 rounded-md px-0.5 text-xs font-bold tabular-nums [appearance:textfield] min-[360px]:text-sm [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" inputMode="decimal" type="number" min="0.01" max={remaining} step="0.01" required value={form.amount} onChange={e=>set('amount',e.target.value)}/></label><div className="min-w-0 rounded-lg bg-secondary p-1.5 min-[360px]:p-2"><p className="text-[11px] text-muted-foreground">{ui('Variance')}</p><output aria-live="polite" className={'mt-1 block break-words text-xs font-bold tabular-nums min-[360px]:text-sm '+(variance<0?'text-destructive':'text-primary')}>{variance>0?'+':''}{receiptAmount(variance)}</output></div></div>}
 {!embedded&&doc&&<div className="rounded-xl bg-slate-50 p-3 text-sm"><strong>{doc.customer_name||doc.commercial_name||doc.party_name||doc.title}</strong><p className="mt-1 text-xs text-slate-500">{doc.invoice_number||doc.handover_number||doc.payment_number||doc.request_number||(doc.collection_date?formatDate(doc.collection_date):'')}</p>{handover&&<p className="mt-2">{ui('Cash still due: {0}',formatXAF(Number(doc.expected_amount||0)-Number(doc.received_amount||0)))}</p>}</div>}
 {!receiptOnly&&!resolveOnly&&<div className={embedded?"grid grid-cols-2 gap-3":"grid gap-4 sm:grid-cols-2"}>
 {kind==='request'&&<div className="sm:col-span-2"><Field title={ui('Confirmed purchase order')}><Select value={form.orderId} onChange={value=>{set('orderId',value);set('amount',source.orders.find(p=>p.id===value)?.total||'');}} options={(source.orders||[]).map(p=>({id:p.id,name:p.po_number+' · '+p.supplier_name+' · '+formatXAF(p.total)}))}/></Field></div>}
 <Field title={handover||customerReceipt?ui('Receive into account'):ui('From account')}><Select value={form.accountId} onChange={value=>set('accountId',value)} options={accounts.map(a=>({id:a.id,name:customerReceipt?a.name:a.name+' · '+formatXAF(a.balance)}))}/></Field>
 {transfer&&<Field title={kind==='replenish'?ui('Petty cash float'):ui('Transfer to account')}><Select value={form.toAccountId} onChange={value=>set('toAccountId',value)} options={destinations.filter(a=>a.id!==form.accountId).map(a=>({id:a.id,name:a.name}))}/></Field>}
 {!(embedded&&handover)&&<Field title={ui('Amount (XAF)')}><Input type="number" min="0.01" step="0.01" max={kind==='petty'?source.pettyCashLimit:kind==='receipt'?doc.available_amount:handover?Math.max(0,Number(doc.expected_amount||0)-Number(doc.received_amount||0)):undefined} required disabled={fixedAmount} value={form.amount} onChange={e=>set('amount',e.target.value)}/></Field>}
 <Field title={ui('Transaction date')}><Input type="date" max={businessDate()} required value={form.date} onChange={e=>set('date',e.target.value)}/></Field>
 {expense&&<Field title={kind==='petty'?ui('Expense category'):ui('Expense ledger account')}><Select value={form.expenseAccountId} onChange={value=>set('expenseAccountId',value)} options={(kind==='petty'?pettyAccounts:source.expenseAccounts||[]).map(a=>({id:a.id,name:a.name}))}/></Field>}
 {kind==='petty'&&<><Field title={ui('Payee')}><Input required value={form.payee} onChange={e=>set('payee',e.target.value)}/></Field><Field title={ui('Cost centre')}><Select value={form.departmentId} onChange={value=>set('departmentId',value)} options={source.departments||[]}/></Field></>}
 {invoiceReceipt&&<div className="sm:col-span-2"><Field title={ui('Receipt memo (optional)')}><Input aria-label={ui('Receipt memo (optional)')} maxLength={1000} value={form.description} onChange={e=>set('description',e.target.value)}/></Field></div>}
 {(transfer||kind==='petty'||kind==='request')&&<div className="sm:col-span-2"><Field title={ui('Purpose / description')}><Input required maxLength={1000} value={form.description} onChange={e=>set('description',e.target.value)}/></Field></div>}
 {!handover&&!recordedDeposit&&<div className="sm:col-span-2"><Field title={ui(kind==='petty'?'Receipt reference (optional)':'Receipt / transaction reference')}><Input aria-label={ui(kind==='petty'?'Receipt reference (optional)':'Receipt / transaction reference')} required={invoiceReceipt||transfer||kind==='request'} value={form.reference} onChange={e=>set('reference',e.target.value)}/></Field></div>}
 {handover&&<div className={embedded?"col-span-2 space-y-3":"space-y-3 sm:col-span-2"}>{(!embedded||variance!==0||form.disputed)&&<Field title={ui('Shortfall / variance explanation')}><Input required={embedded&&variance<0} value={form.varianceReason} onChange={e=>set('varianceReason',e.target.value)} placeholder={ui('Required if the cash received is short')}/></Field>}<div className="flex items-center justify-between gap-2"><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.disputed} onChange={e=>set('disputed',e.target.checked)}/>{ui('Flag this handover for reconciliation')}</label>{embedded&&cashHelp}</div></div>}
 </div>}
 {kind==='receipt'&&allocations.length>0&&<div className="rounded-xl border p-3"><h3 className="mb-2 text-xs font-semibold">{ui('Applied to invoices')}</h3>{allocations.map(a=><p key={a.invoice_id} className="flex justify-between gap-3 py-1 text-xs"><span>{invoiceRows.find(i=>i.id===a.invoice_id)?.invoice_number}</span><strong>{formatXAF(a.amount)}</strong></p>)}{doc.more_invoices&&<p className="mt-2 text-xs text-slate-500">{ui('The first 50 unpaid invoices are included. Remaining invoices appear after these are settled.')}</p>}</div>}
 {(expense||receiptOnly)&&<ReceiptField label={ui('Expense receipt (image or PDF)')} fileUri={form.receiptFileUri} onChange={value=>set('receiptFileUri',value)}/>}
 {resolveOnly&&<Field title={ui('Resolution explanation')}><Input required value={form.varianceReason} onChange={e=>set('varianceReason',e.target.value)}/></Field>}
 {activeAccount&&!embedded&&!customerReceipt&&<p className="text-xs text-slate-500">{ui('Current recorded balance: ')}{formatXAF(activeAccount.balance)}</p>}
 {!(embedded&&handover)&&cashHelp}
 {customerReceipt&&<p className="text-xs font-medium text-slate-600">{ui('Saving posts the payment directly to this account.')}</p>}
 {kind==='request'&&<p className="text-xs text-slate-600">{ui('Record the payment after paying the supplier.')}</p>}
 {pettyIssue&&<p role="alert" className="text-sm text-slate-800">{pettyIssue}</p>}
 {customerReceipt&&receiptOptionsError&&<p role="alert" className="text-sm text-red-700">{uiMessage(receiptOptionsError)}</p>}
 {customerReceipt&&!receiptOptions&&!receiptOptionsError&&<p role="status" className="text-sm text-slate-700">{ui('Loading deposit accounts…')}</p>}
 {!receiptOnly&&!resolveOnly&&(!customerReceipt||receiptOptions)&&!accounts.length&&<p role="alert" className="text-sm text-slate-700">{kind==='petty'?ui('A General Manager must configure an active petty cash float with a ledger account first.'):ui('A General Manager must configure an active treasury account linked to the ledger first.')}</p>}
 {transfer&&!destinations.some(a=>a.id!==form.accountId)&&<p role="status" className="text-xs text-slate-600">{ui('An administrator must configure a separate permitted destination account first.')}</p>}
 {error&&<p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}
 <DialogFooter className="flex-wrap gap-2">{onBack&&<Button type="button" variant="outline" disabled={busy} onClick={onBack}>{ui('Choose another depositor')}</Button>}{!embedded&&<Button type="button" variant="outline" disabled={busy} onClick={onClose}>{ui('Cancel')}</Button>}<Button type="submit" className={embedded?'w-full rounded-xl '+(variance<0?'min-h-12':'min-h-14'):undefined} variant={embedded&&variance<0?'outline':'default'} disabled={busy||readOnly||!!pettyIssue||(receiptOnly?!form.receiptFileUri:resolveOnly?!form.varianceReason.trim():!form.accountId||!accounts.length||transfer&&!form.toAccountId)}>{busy?ui('Saving...'):embedded&&handover?ui(variance<0?'Confirm with variance':'Confirm receipt'):recordedDeposit?ui('Confirm receipt'):kind==='request'||customerReceipt?ui('Record payment'):ui('Confirm and save')}</Button></DialogFooter>
 </fieldset></form></>;
 return embedded?<div data-inline-cash-receipt data-cash-shortfall={variance<0?'':undefined}>{content}</div>:<Dialog open onOpenChange={value=>{if(!value&&!busy)onClose();}}><DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">{content}</DialogContent></Dialog>;
}
