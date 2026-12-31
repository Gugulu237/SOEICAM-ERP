import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {isInDateRange} from '@/lib/accounting-period';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import MobilePurchaseOverview,{MobileOrderCard} from './MobilePurchaseOverview';
import {MobilePurchaseProgress,MobilePurchaseItems} from './MobilePurchaseOrder';
import {SupplierTransactionHeader,supplierTransactionClass,supplierTransactionBody,supplierTransactionFooter} from '@/components/suppliers/SupplierTransactionLayout';

/* localized-messages */
import { uiMessage } from '@/lib/i18n';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React,{useCallback,useEffect,useRef,useState} from 'react';
import dynamic from 'next/dynamic';
import {useSearchParams} from '@/lib/router';
import {useMenuBack} from '@/hooks/useMenuBack';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {isUnpaidSupplierBill,purchasePath,purchaseSections} from '@/lib/purchase-workspace';
import PageHeader from '@/components/shared/PageHeader';
import KPICard from '@/components/shared/KPICard';
import StatusBadge from '@/components/shared/StatusBadge';
import Register from '@/components/shared/DataTable';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription,DialogFooter} from '@/components/ui/dialog';
import {useToast} from '@/components/ui/use-toast';
import {supplierInvoke,SupplierOrderForm,SupplierReceiveForm,SupplierPaymentForm,SupplierBillSummary,SupplierVatTotals,NativeSelect} from '@/components/suppliers/SupplierDialogs';
import {downloadPurchaseOrder,purchaseOrderEmail} from '@/lib/supplier-documents';
import {approveCashDisbursement,rejectCashDisbursement,releaseCashDisbursement} from '@/lib/purchase-payments';
import {purchaseQuoteAmounts} from '@/lib/purchase-vat';
import {formatAccountingXAF,formatDate,formatXAF} from '@/lib/formatters';
import {Plus,RefreshCw,ShoppingCart,Users,PackageCheck,Wallet,ShieldCheck,ArrowRight,ReceiptText,Download,Mail} from 'lucide-react';

const Suppliers=dynamic(()=>import('@/components/suppliers/SupplierWorkspace'),{loading:()=> <p role="status" className="py-12 text-center text-slate-500">{ui("Loading suppliers...")}</p>});
const UnsoldStockReturns=dynamic(()=>import('@/components/distribution/UnsoldStockReturns'),{ssr:false});
const icons={orders:ShoppingCart,suppliers:Users,receiving:PackageCheck,bills:ReceiptText,payments:Wallet};
const receiving=order=>['approved','partially_received'].includes(order.status);
const textMatch=(row,term,fields)=>fields.some(key=>String(row[key] || '').toLowerCase().includes(term.toLowerCase().trim()));
function DataTable({columns,data,...props}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  return <Register key={data.map(row=>row.id).join(',')} {...props} data={data} columns={columns.map(c=>({...c,render:c.render?(_value,row)=>c.render(row):undefined}))}/>;
}

function OrderSupplierSettlement({order,unpaidBills,paidValue,canAdvance,onPay}){
  return <section className="space-y-3 rounded-xl border bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="text-sm font-semibold">{ui('Payment terms')}</h3>
        <p className="text-xs text-muted-foreground">{ui(order.payment_terms==='cash'?'Pay cash':'Buy on credit')}</p>
      </div>
      {paidValue>0&&<p className="text-sm">{ui('Paid')} · <strong>{formatXAF(paidValue)}</strong></p>}
      {canAdvance&&<Button className="min-h-11" size="sm" variant="outline" onClick={()=>onPay({order})}>{ui('Record cash payment')}</Button>}
    </div>
    {unpaidBills.map(bill=><div key={bill.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
      <div>
        <p className="text-sm font-semibold">{bill.bill_number} · {formatXAF(bill.balance)}</p>
        <p className="text-xs text-muted-foreground">{ui('Due')} {formatDate(bill.due_date)}</p>
      </div>
      <Button className="min-h-11" size="sm" variant="outline" onClick={()=>onPay({bill})}>{ui('Pay supplier bill')}</Button>
    </div>)}
  </section>;
}

export function PurchaseOrderDialog({orderId,compose,onClose,onSaved,openSupplier,onOpenOrder}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;
  const phone=usePhoneLayout();

  const [data,setData]=useState(null),[supplierId,setSupplierId]=useState(''),[mode,setMode]=useState(compose==='receive'?'receive':orderId?'view':'choose');
  const [error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[reason,setReason]=useState(''),[rejecting,setRejecting]=useState(false);
  const [payment,setPayment]=useState(null);
  const {toast}=useToast(),sequence=useRef(0);
  const load=useCallback(async()=>{
    const n=++sequence.current;setLoading(true);setError('');
    try{
      const result=await supplierInvoke({action:'purchasesWorkspace',orderId,compose:!orderId,supplierId});
      if(n!==sequence.current)return;
      setData(result);
      if(!orderId&&result.supplier)setMode('edit');
    }catch(e){if(n===sequence.current)setError(e.message);}
    finally{if(n===sequence.current)setLoading(false);}
  },[orderId,supplierId]);
  useEffect(()=>{load();return()=>{sequence.current++;};},[load]);
  const order=data?.order,p=data?.permissions || {},supplier=data?.supplier,lines=data?.orderLines || [];
  async function decide(approve){if(busy)return;setBusy(true);setError('');try{await supplierInvoke({action:approve?'confirmSupplierOrder':'rejectSupplierOrder',orderId:order.id,reason});toast({title:approve?ui("Purchase order confirmed"):ui("Purchase order refused")});onSaved();await load();setRejecting(false);}catch(e){setError(e.message);}finally{setBusy(false);}}
  function saved(result){
    onSaved(result);
    if(result.order?.status==='approved'){
      if(!orderId&&onOpenOrder){onOpenOrder(result.order.id);return false;}
    }
    if(orderId&&(result.order?.status==='approved'||result.receipt||result.payment)){
      setMode('view');
      setPayment(null);
      load();
      return false;
    }
  }
  const orderPayments=data?.orderPayments,postedPayments=(orderPayments||[]).filter(payment=>payment.status==='posted'),paidValue=postedPayments.reduce((sum,payment)=>sum+Number(payment.amount||0),0),advancePaid=postedPayments.filter(payment=>!payment.bill_id).reduce((sum,payment)=>sum+Number(payment.amount||0),0),receivedValue=Math.round(lines.reduce((sum,line)=>sum+(order?.price_includes_vat===true?purchaseQuoteAmounts(line.received_quantity||0,line.unit_price,line.tax_rate||0,true).total:Number(line.received_quantity||0)*Number(line.unit_price||0)*(1+Number(line.tax_rate||0)/100)),0)*100)/100;
  const unpaidBills=(data?.orderBills || []).filter(bill=>['open','overdue','partially_paid'].includes(bill.status)&&Number(bill.balance)>0);
  const advanceRemaining=Math.max(0,Math.round((Number(order?.total || 0)-paidValue)*100)/100);
  const canSettle=p.pay&&order&&!data.requires_supplier_split&&!order.historical_settlement_id&&['approved','partially_received','received','billed'].includes(order.status);
  const canAdvance=canSettle&&order.status==='approved'&&order.payment_terms==='cash'&&!order.cash_disbursed&&!order.supplier_catalogue_review_required&&!(data.orderBills || []).some(bill=>bill.status!=='cancelled')&&advanceRemaining>0;
  const canEdit=p.purchase && (!order || order.status==='draft') && !data?.requires_supplier_split;
  const primaryActions=order&&<>{canEdit&&<Button disabled={busy} onClick={()=>setMode('edit')}>{ui("Edit draft")}</Button>}{p.approve&&order.status==='pending_approval'&&!data.requires_supplier_split&&<Button disabled={busy} onClick={()=>decide(true)}><ShieldCheck size={15} className="mr-1"/>{ui("Confirm existing order")}</Button>}{p.receive&&receiving(order)&&!data.requires_supplier_split&&<Button disabled={busy} onClick={()=>setMode('receive')}><PackageCheck size={15} className="mr-1"/>{ui("Receive goods")}</Button>}</>;
  const secondaryActions=order&&<>{p.approve&&order.status==='pending_approval'&&!data.requires_supplier_split&&<Button disabled={busy} variant="outline" onClick={()=>setRejecting(true)}>{ui("Refuse order")}</Button>}{p.suppliers&&!data.requires_supplier_split&&['approved','partially_received','received','billed'].includes(order.status)&&<><Button variant="outline" disabled={busy} onClick={()=>downloadPurchaseOrder(order,lines)}><Download size={15} className="mr-1"/>{ui("Print PO")}</Button>{supplier?.email&&<Button asChild variant="outline"><a href={purchaseOrderEmail(supplier,order,lines)}><Mail size={15} className="mr-1"/>{ui("Email draft")}</a></Button>}</>}{p.suppliers&&supplier&&<Button disabled={busy} variant="outline" onClick={()=>openSupplier(supplier.id)}>{ui("Supplier history ")}<ArrowRight size={14} className="ml-1"/></Button>}</>;
  const hasPrimary=order&&(canEdit||p.approve&&order.status==='pending_approval'&&!data.requires_supplier_split||p.receive&&receiving(order)&&!data.requires_supplier_split);
  if(!loading&&supplier&&mode==='edit'&&canEdit)return <SupplierOrderForm key={supplier.id} data={data} order={order} onClose={onClose} onSaved={saved} onChangeSupplier={()=>{setSupplierId('');setMode('choose');}} onManageCatalogue={p.suppliers?()=>openSupplier(supplier.id,'items'):undefined}/>;
  if(!loading&&mode==='receive'&&p.receive&&order&&receiving(order)&&!data?.requires_supplier_split)return <SupplierReceiveForm data={data} order={order} onClose={()=>setMode('view')} onSaved={saved}/>;
  if(!loading&&payment&&canSettle)return <SupplierPaymentForm data={data} bill={payment.bill} order={payment.order} advanceRemaining={advanceRemaining} onClose={()=>setPayment(null)} onSaved={saved}/>;
  return <Dialog open onOpenChange={value=>{if(!value&&!busy)onClose();}}><DialogContent className={"max-h-[92vh] max-w-5xl overflow-y-auto "+supplierTransactionClass}><SupplierTransactionHeader phone={phone} title={order?.po_number || (orderId?ui("Purchase order"):ui("New purchase order"))} description={phone&&order?order.supplier_name+" · "+formatDate(order.order_date):p.receive?ui("Save the purchase order, then record goods as they arrive."):undefined} onBack={onClose} disabled={busy}/><div className={supplierTransactionBody}>
    {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{uiMessage(error)}<button className="ml-2 underline" disabled={busy} onClick={load}>{ui("Retry loading")}</button></p>}
    {loading?<p role="status" className="py-12 text-center text-slate-500">{ui("Loading purchase details...")}</p>:data&&!order?<div className="space-y-4"><label className="block text-sm font-medium">{ui("Choose a supplier")}<NativeSelect aria-label={ui("Purchase supplier")} value={supplierId} onChange={e=>setSupplierId(e.target.value)}><option value="">{ui("Select supplier")}</option>{data.suppliers.filter(s=>s.is_active!==false).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</NativeSelect></label>{p.suppliers&&<Button variant="outline" onClick={()=>openSupplier()}>{ui("Manage / add suppliers")}</Button>}<p className="text-xs text-slate-500">{ui("Choose the supplier, items, quantities and agreed prices.")}</p></div>:order&&<>
      {!phone&&<div className="flex flex-wrap items-start justify-between gap-3 rounded-xl bg-slate-50 p-4"><div><h2 className="font-semibold">{order.supplier_name}</h2><p className="mt-1 text-sm text-slate-500">{formatDate(order.order_date)}{ui(" · Requested by ")}{order.requested_by_name || ui("Not recorded")}</p><p className="text-xs text-slate-500">{ui("Expected ")}{formatDate(order.expected_date)}</p></div><div className="text-right"><StatusBadge status={order.status==='approved'?'confirmed':order.status}/><p className="mt-2 text-xl font-bold">{formatXAF(order.total)}</p></div></div>}
      {data.requires_supplier_split&&<p role="alert" className="rounded-lg bg-slate-50 p-3 text-sm text-slate-900">{ui("This historical order contains multiple suppliers. Review and split or reconcile it before receiving or sending a supplier order.")}</p>}
      {phone&&p.finance&&<MobilePurchaseProgress order={order} payments={orderPayments} advancePaid={advancePaid} receivedValue={receivedValue} unpaidBills={unpaidBills}/>}
      {canSettle&&<OrderSupplierSettlement order={order} unpaidBills={unpaidBills} paidValue={paidValue} canAdvance={canAdvance} onPay={setPayment}/>}
      {phone?<MobilePurchaseItems lines={lines} products={data.products||[]}/>:<div className="overflow-x-auto rounded-xl border"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3">{ui("Item")}</th><th className="p-3">{ui("Quantity")}</th><th className="p-3">{ui("Unit cost")}</th><th className="p-3">{ui("Received")}</th><th className="p-3 text-right">{ui("Total")}</th></tr></thead><tbody>{lines.map(l=><tr className="border-t" key={l.id}><td className="p-3">{l.product_name}</td><td className="p-3">{l.quantity} {l.unit}</td><td className="p-3">{formatXAF(l.unit_price)} / {l.unit}</td><td className="p-3">{Number(l.received_quantity || 0)} {l.unit}</td><td className="p-3 text-right">{formatXAF(l.total)}</td></tr>)}</tbody></table></div>}
      {!!data.receipts?.length&&<section className="space-y-2"><h3 className="text-sm font-semibold">{ui('Purchase receipts')}</h3>{data.receipts.map(r=><details key={r.id} className="rounded-lg border p-3 text-sm">
        <summary className="cursor-pointer">{r.receipt_number} · {formatDate(r.receipt_date)}{r.received_by_name&&' · '+r.received_by_name}</summary>
        {r.receipt_counts?.map(c=><p key={c.po_line_id} className="mt-2">{c.product_name} · {ui(c.expected==null?'Ordered':'Expected this delivery')} {c.expected??c.ordered} {c.unit} · {ui('Received')} {c.received} {c.unit}</p>)}
        {r.receipt_memo&&<p className="mt-2 whitespace-pre-wrap"><strong>{ui('Receipt memo')}</strong> {r.receipt_memo}</p>}</details>)}</section>}
      <div className="flex flex-wrap justify-between gap-3 text-sm"><p className="max-w-xl text-slate-600">{order.notes}</p>{order.price_includes_vat===true?<div className="w-full max-w-sm rounded-xl border bg-white p-4"><SupplierVatTotals subtotal={order.subtotal} tax={order.tax_total} total={order.total} estimate/></div>:<div className="text-right text-slate-500">{ui("Subtotal ")}{formatXAF(order.subtotal)}<br/>{ui("Tax ")}{formatXAF(order.tax_total)}</div>}</div>
      {order.supplier_catalogue_review_required && <div role="status" className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900"><p>{ui('Review these materials in Items supplied before confirming the order.')}</p>{p.suppliers && supplier && <Button className="mt-2" size="sm" variant="outline" onClick={()=>openSupplier(supplier.id,'items')}>{ui('Review supplier materials')}</Button>}</div>}
      {phone?<details className="rounded-xl border bg-white p-3"><summary className="min-h-8 cursor-pointer text-xs font-semibold">{p.suppliers?ui('Order tools'):ui('Details')}</summary><div className="mt-2 space-y-3"><div className="flex items-start justify-between gap-3 text-xs"><div><p>{ui('Expected ')}{formatDate(order.expected_date)}</p><p className="mt-1 text-muted-foreground">{ui('Requested by')}: {order.requested_by_name||ui('Not recorded')}</p></div><StatusBadge status={order.status==='approved'?'confirmed':order.status}/></div><strong className="block text-sm">{ui('Order total')}: {formatXAF(order.total)}</strong><div className="flex flex-col gap-2">{secondaryActions}</div></div></details>:<div className="flex flex-wrap gap-2">{primaryActions}{secondaryActions}</div>}
      {rejecting&&<div className="space-y-3 rounded-lg border bg-slate-50 p-4"><label className="block text-sm">{ui("Reason for refusal")}<Input aria-label={ui("Reason for refusal")} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy}/></label><Button variant="destructive" disabled={busy} onClick={()=>decide(false)}>{ui("Confirm refusal")}</Button></div>}
      {order.approved_at&&<p className="text-xs text-slate-500">{ui("Authorized by General Manager · ")}{formatDate(order.approved_at)}{ui(". Submitted quantities and costs are read-only.")}</p>}
    </>}</div>{phone&&hasPrimary&&<DialogFooter data-mobile-action-bar className={supplierTransactionFooter+" [&>button]:min-h-14 [&>button]:w-full"}>{primaryActions}</DialogFooter>}
  </DialogContent></Dialog>;
}

export function PurchaseBillDialog({bill,onClose,onSaved}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const [data,setData]=useState(null),[error,setError]=useState('');
  useEffect(()=>{let active=true;supplierInvoke({action:'supplierWorkspace',supplierId:bill.supplier_id}).then(result=>{if(active)setData(result);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[bill.supplier_id]);
  if(data?.permissions.pay){const fresh=data.bills.find(b=>b.id===bill.id);if(fresh&&isUnpaidSupplierBill(fresh))return <SupplierPaymentForm data={data} bill={fresh} onClose={onClose} onSaved={onSaved}/>;}
  return <Dialog open onOpenChange={v=>{if(!v)onClose();}}><DialogContent><DialogHeader><DialogTitle>{ui("Supplier payment")}</DialogTitle><DialogDescription>{ui("The payment amount is checked against the current bill balance.")}</DialogDescription></DialogHeader><p role={error?'alert':'status'} className="py-5 text-sm text-slate-600">{error || (data?ui("This bill is already settled or your role cannot request its payment."):ui("Checking the current supplier bill..."))}</p></DialogContent></Dialog>;
}

export default function PurchasesWorkspace() {
  const session=useCurrentUser();
  return <PurchaseRegister key={(session.principalRole||session.role)+':'+(session.employee?.id||'')} session={session}/>;
}

function PurchaseRegister({session}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const phone=usePhoneLayout();
  const {role,principalRole,employee,loading:userLoading}=session,[params,setParams]=useSearchParams(),{toast}=useToast();
  const backToApp=useMenuBack('/');
  const backToMenu=useMenuBack('/purchases'),backToOrders=useMenuBack('/purchases?section=orders');
  const sections=purchaseSections(principalRole||role,employee);
  const ordersOnly=sections.length>0&&!sections.some(s=>s.key==='suppliers');
  const orderId=params.get('order'),compose=params.get('compose');
  const requested=params.get('section') || (orderId||compose?'orders':params.get('supplier')?'suppliers':'home');
  const section=ordersOnly&&requested==='home'?'orders':sections.some(s=>s.key===requested)?requested:'home';
  const canOpen=sections.length>0&&(!ordersOnly||(['orders','receiving'].includes(section)&&(!compose||['order','receive'].includes(compose))));
  const [data,setData]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[term,setTerm]=useState(''),[status,setStatus]=useState('all'),[busy,setBusy]=useState(''),[bill,setBill]=useState(null),[billSummary,setBillSummary]=useState(null),[reason,setReason]=useState(''),[rejection,setRejection]=useState(null);
  const [period,setPeriod]=useState({from:'',to:''});
  const sequence=useRef(0),p=data?.permissions || {};
  const load=useCallback(async()=>{if(userLoading||!canOpen||section==='suppliers'||section==='home'&&!phone)return;const n=++sequence.current;setLoading(true);setError('');try{const result=await supplierInvoke({action:'purchasesWorkspace',section:section==='home'?'orders':section});if(section==='home'&&result.permissions?.finance){const finance=await supplierInvoke({action:'purchasesWorkspace',section:'bills'});result.bills=finance.bills;result.payments=finance.payments;}if(n===sequence.current)setData(result);}catch(e){if(n===sequence.current)setError(e.message);}finally{if(n===sequence.current)setLoading(false);}},[section,userLoading,phone,canOpen]);
  useEffect(()=>{setData(null);setTerm('');setStatus('all');load();return()=>{sequence.current++;};},[load]);
  function navigate(values){
    if(section==='home' && values.unpaidOnly) setPeriod({from:'',to:''});
    setParams(new URLSearchParams(purchasePath(values).split('?')[1] || ''));
  }
  function close(){setParams(q=>{q.delete('order');q.delete('compose');return q;});}
  async function action(id,fn,title){if(busy)return;setBusy(id);try{await fn();toast({title});setRejection(null);setReason('');await load();}catch(e){toast({title:ui("Unable to complete action"),description:e.message,variant:'destructive'});}finally{setBusy('');}}
  const allOrders=data?.orders || [],allPayments=data?.payments || [];
  const orders=section==='orders'?allOrders.filter(order=>isInDateRange(order.order_date,period)):allOrders;
  const unpaidOnly=section==='bills' && params.get('tab')==='unpaid';
  const bills=(data?.bills || []).filter(bill=>isInDateRange(bill.bill_date,period) && textMatch(bill,term,['bill_number','supplier_name','po_number']));
  const payments=allPayments.filter(payment=>isInDateRange(payment.payment_date,period));
  const pendingOrders=orders.filter(o=>o.status==='pending_approval'),awaiting=orders.filter(receiving);
  const unpaid=bills.filter(isUnpaidSupplierBill),pendingPayments=payments.filter(p=>p.status==='pending_approval');
  const creditOrdersAwaitingReceipt=awaiting.filter(order=>order.payment_terms==='credit'&&!order.historical_settlement_id&&textMatch(order,term,['po_number','supplier_name']));
  const orderRows=(section==='receiving'?awaiting:orders).filter(o=>(status==='all'||o.status===status)&&textMatch(o,term,['po_number','supplier_name','requested_by_name']));
  const orderColumns=[
    {key:'po_number',label:ui("Purchase order"),render:o=><button className="font-semibold text-slate-900 underline-offset-4 hover:underline" onClick={()=>navigate({section,order:o.id})}>{o.po_number}</button>},
    {key:'supplier_name',label:ui("Supplier"),render:o=>p.suppliers?<button className="text-left hover:underline" onClick={()=>navigate({section:'suppliers',supplier:o.supplier_id})}>{o.supplier_name || ui("Not recorded")}</button>:o.supplier_name},
    {key:'order_date',label:ui("Order date"),render:o=>formatDate(o.order_date)},
    {key:'requested_by_name',label:ui("Requested by")},
    {key:'total',label:ui("Amount"),sortValue:o=>Number(o.total)||0,render:o=>formatXAF(o.total)},
    {key:'status',label:ui("Status"),render:o=><div><StatusBadge status={o.status==='approved'?'confirmed':o.status}/>{o.supplier_catalogue_review_required && <p className="mt-1 text-xs text-slate-800">{ui('Supplier verification required')}</p>}</div>},
    {key:'actions',label:'',render:o=><Button size="sm" variant="outline" onClick={()=>navigate({section,order:o.id,compose:section==='receiving'?'receive':undefined})}>{section==='receiving'?ui("Receive goods"):p.approve&&o.status==='pending_approval'?ui("Review existing order"):ui("Open order")}</Button>},
  ];
  const paymentColumns=[{key:'payment_number',label:ui("Payment")},{key:'party_name',label:ui("Supplier")},{key:'payment_date',label:ui("Date"),render:v=>formatDate(v.payment_date)},{key:'amount',label:ui("Amount"),render:v=>formatXAF(v.amount)},{key:'treasury_account_name',label:ui("Account")},{key:'reference',label:ui("Reference")},{key:'status',label:ui("Status"),render:v=><StatusBadge status={v.status}/>},{key:'actions',label:'',render:v=><div className="flex flex-wrap gap-2">{p.approve&&v.status==='pending_approval'&&<><Button size="sm" disabled={!!busy} onClick={()=>action(v.id,()=>approveCashDisbursement({payment:v}),'Payment approved for release')}>{ui("Authorize")}</Button><Button size="sm" variant="outline" disabled={!!busy} onClick={()=>setRejection(v)}>{ui("Refuse")}</Button></>}{p.pay&&v.status==='approved'&&v.payment_method!=='cheque'&&<Button size="sm" disabled={!!busy} onClick={()=>action(v.id,()=>releaseCashDisbursement({payment:v,treasuryAccount:{id:v.treasury_account_id},requestKey:'supplier-release-'+v.id}),'Approved payment released')}>{ui("Release payment")}</Button>}{v.payment_method==='cheque'&&v.status!=='posted'&&<a className="text-xs underline" href="/cashier?view=cheques">{ui("Cheque desk · both signatures required")}</a>}</div>}];
  if(userLoading)return <p role="status" className="py-14 text-center text-slate-500">{ui('Loading purchases...')}</p>;
  if(!canOpen)return <p role="alert">{ordersOnly?ui('This Purchases section is reserved for authorized purchasing, warehouse or finance staff.'):ui('Your role does not allow {0}.',ui('Purchases'))}</p>;
  if(section==='home'&&phone)return <MobilePurchaseOverview data={data} loading={loading} error={error} sections={sections} onOpen={navigate} onRefresh={load} onBack={backToApp}/>;
  if(section==='home')return <div className="min-w-0 space-y-5">
    <PageHeader title={ui('Purchases')}/>
    <nav aria-label={ui('Purchases sections')} className="mx-auto grid max-w-5xl grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
      {sections.filter(s=>s.key!=='receiving').map(s=>{const Icon=icons[s.key];return <button type="button" key={s.key} aria-label={s.label} onClick={()=>navigate({section:s.key})} className="group flex min-h-40 min-w-0 flex-col items-center justify-center gap-4 rounded-2xl border border-slate-200 bg-white px-3 py-6 text-center shadow-sm transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 sm:min-h-48">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon size={28} strokeWidth={1.7} aria-hidden="true"/></span>
        <span className="break-words text-sm font-semibold text-slate-900 sm:text-base">{s.label}</span>
      </button>;})}
    </nav>
  </div>;
  return <div className="space-y-5">{section!=='suppliers'&&<PageHeader back={{onClick:ordersOnly?backToApp:section==='receiving'?backToOrders:backToMenu,label:ordersOnly?ui('Back'):section==='receiving'?ui('Purchase orders'):ui('Purchases menu')}} title={sections.find(s=>s.key===section)?.label||ui("Purchases")} actions={section!=='suppliers'&&<div className="flex flex-wrap gap-2"><Button variant="outline" disabled={loading} onClick={load}><RefreshCw size={15} className="mr-1"/>{ui("Refresh")}</Button>{section==='orders'&&p.receive&&<Button variant="outline" onClick={()=>navigate({section:'receiving'})}><PackageCheck size={15} className="mr-1"/>{ui('Receive goods')}</Button>}{section==='orders'&&p.purchase&&<Button onClick={()=>navigate({section:'orders',compose:'order'})}><Plus size={15} className="mr-1"/>{ui("New purchase order")}</Button>}</div>}/>}

    {section==='receiving'&&['admin','warehouse_manager'].includes(role)&&<UnsoldStockReturns mode="receive"/>}
    {section==='suppliers'?<Suppliers embedded/>:<>
      {error&&<p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{uiMessage(error)}<button className="ml-3 underline" onClick={load}>{ui("Try again")}</button></p>}
      {loading?<p role="status" className="py-14 text-center text-slate-500">{ui("Loading purchases...")}</p>:data&&<>
        {['orders','bills','payments'].includes(section)&&<AccountingPeriodPicker {...period} allowOpen onChange={setPeriod}/>}
        {!['bills','payments'].includes(section)?<>
          {section==='receiving'?<div className="grid gap-3 sm:grid-cols-2"><KPICard title={ui('Awaiting goods')} value={awaiting.length} subtitle={ui('Ordered or partially received')}/><KPICard title={ui('Partially received')} value={awaiting.filter(order=>order.status==='partially_received').length}/></div>:<div className="grid gap-3 sm:grid-cols-3">{p.approve&&pendingOrders.length>0&&<KPICard title={ui("Earlier orders to confirm")} value={pendingOrders.length}/>}<KPICard title={ui("Awaiting goods")} value={awaiting.length} subtitle={ui("Ordered or partially received")}/><KPICard title={ui("Purchase orders")} value={orders.filter(o=>o.status!=='cancelled').length} subtitle={period.from||period.to?ui("Order date"):ordersOnly?undefined:ui("All company orders")}/></div>}
          <div className="flex flex-wrap gap-3"><Input aria-label={ui("Search purchase orders")} placeholder={ui("Search orders, suppliers or requesters...")} value={term} onChange={e=>setTerm(e.target.value)} className="sm:max-w-sm"/>{section==='orders'&&<NativeSelect aria-label={ui("Purchase order status")} value={status} onChange={e=>setStatus(e.target.value)} className="sm:max-w-52">{[['all',ui("All statuses")],['draft','Draft'],['pending_approval',ui("Earlier orders to confirm")],['approved',ui('Confirmed order')],['partially_received',ui("Partially received")],['received','Received'],['billed','Billed'],['cancelled','Cancelled']].map(([key,label])=><option key={key} value={key}>{label}</option>)}</NativeSelect>}</div>
          {section==='receiving'&&<p className="text-sm text-slate-500">{ui("Receive actual quantities against confirmed orders. Batch, expiry, stock and the linked supplier bill are recorded together.")}</p>}
          <DataTable stateKey={'purchase-orders:'+section} defaultSort={{column:'order_date',direction:'desc'}} mobileRow={order=><MobileOrderCard order={order} onOpen={()=>navigate({section,order:order.id,compose:section==='receiving'?'receive':undefined})} actionLabel={section==='receiving'?ui('Receive goods'):ui('Open order')}/>} columns={orderColumns} data={orderRows} emptyMessage={section==='receiving'?ui("No orders awaiting goods."):ui("No purchase orders match this view.")}/>
        </>:<>
          {section==='bills'?<div className="grid gap-3 sm:grid-cols-2"><KPICard title={ui('Unpaid supplier bills')} to={purchasePath({section:'bills',unpaidOnly:true})} icon={ArrowRight} value={formatAccountingXAF(unpaid.reduce((sum,b)=>sum+Number(b.balance),0))} subtitle={ui('{0} registered bills',unpaid.length)}/><KPICard title={ui('Overdue bills')} value={formatAccountingXAF(unpaid.filter(b=>b.due_date&&b.due_date<data.date).reduce((sum,b)=>sum+Number(b.balance),0))} subtitle={ui('Included in unpaid bills')}/></div>:<div className="grid gap-3 sm:grid-cols-3"><KPICard title={ui('Awaiting authorization')} value={pendingPayments.length} subtitle={formatXAF(pendingPayments.reduce((sum,v)=>sum+Number(v.amount),0))}/><KPICard title={ui('Approved for release')} value={formatXAF(payments.filter(v=>v.status==='approved').reduce((sum,v)=>sum+Number(v.amount),0))}/><KPICard title={ui('Posted payments')} value={formatXAF(payments.filter(v=>v.status==='posted').reduce((sum,v)=>sum+Number(v.amount),0))}/></div>}
          <Input aria-label={section==='bills'?ui('Search supplier bills'):ui('Search purchase payments')} placeholder={section==='bills'?ui('Search supplier, bill or order...'):ui('Search supplier, payment or reference...')} value={term} onChange={e=>setTerm(e.target.value)} className="sm:max-w-sm"/>
          {section==='bills'&&<>{!unpaidOnly&&creditOrdersAwaitingReceipt.length>0&&<section aria-label={ui('Credit orders awaiting receipt')} className="space-y-3 rounded-xl border bg-white p-4">
            <div><h2 className="font-semibold">{ui('Credit orders awaiting receipt')}</h2><p className="mt-1 text-xs text-muted-foreground">{ui('Confirm the quantities received to create the supplier bill. Amounts below are order totals.')}</p></div>
            {creditOrdersAwaitingReceipt.map(order=><article key={order.id} className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
              <div className="min-w-0"><p className="text-sm font-semibold">{order.po_number} · {order.supplier_name}</p><p className="mt-1 text-xs text-muted-foreground">{ui('Order date')} {formatDate(order.order_date)} · {ui('Order total')} {formatXAF(order.total)}</p><span className="mt-2 inline-block rounded-md bg-secondary px-2 py-1 text-xs font-semibold">{ui('Awaiting receipt')}</span></div>
              <Button variant="outline" className="min-h-11" onClick={()=>navigate({section:'receiving',order:order.id,compose:'receive'})}>{ui('Receive and create bill')}</Button>
            </article>)}
          </section>}<div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="font-semibold">{ui(unpaidOnly?'Unpaid supplier bills':'Supplier bills')}</h2><p className="text-xs text-slate-500">{ui("Bill balances include outstanding amounts only; requests do not reduce them.")}</p></div>
            {unpaidOnly&&<Button variant="outline" onClick={()=>navigate({section:'bills'})}>{ui('All bills')}</Button>}
          </div>
          <DataTable stateKey={unpaidOnly?'purchase-bills-unpaid':'purchase-bills-all'} defaultSort={unpaidOnly?{column:'due_date',direction:'asc'}:undefined} data={unpaidOnly?unpaid:bills} columns={[{key:'bill_number',label:ui('Bill'),render:v=><div className="font-medium"><button className="text-left underline-offset-4 hover:underline" onClick={()=>setBillSummary(v)}>{v.bill_number}</button><p className="text-xs font-normal text-slate-400">{v.po_number} {v.receipt_number}</p></div>},{key:'supplier_name',label:ui('Supplier'),render:v=><button className="text-left hover:underline" onClick={()=>navigate({section:'suppliers',supplier:v.supplier_id,supplierTab:'bills'})}>{v.supplier_name}</button>},{key:'bill_date',label:ui('Bill date'),render:v=>formatDate(v.bill_date)},{key:'due_date',label:ui('Due'),sortValue:v=>v.due_date||'9999-12-31',render:v=><span className={isUnpaidSupplierBill(v)&&v.due_date&&v.due_date<data.date?'text-red-600':''}>{formatDate(v.due_date)}</span>},{key:'balance',label:ui('Unpaid'),sortValue:v=>Number(v.balance),render:v=><strong>{formatAccountingXAF(v.balance)}</strong>},{key:'total',label:ui('Total'),sortValue:v=>Number(v.total),render:v=>formatAccountingXAF(v.total)},{key:'amount_paid',label:ui('Paid'),sortValue:v=>Number(v.amount_paid),render:v=>formatAccountingXAF(v.amount_paid)},{key:'status',label:ui('Status'),render:v=><StatusBadge status={v.status}/>},{key:'actions',label:'',render:v=>p.pay&&isUnpaidSupplierBill(v)&&<Button size="sm" variant="outline" disabled={allPayments.some(p=>p.po_id===v.po_id&&['pending_approval','approved'].includes(p.status))} onClick={()=>setBill(v)}>{ui("Request payment")}</Button>}]} emptyMessage={ui(unpaidOnly?"No unpaid supplier bills match this view.":"No registered supplier bills. Receive goods or review existing receipts in the supplier history.")}/>
          </>}
          {section==='payments'&&<><h2 className="pt-3 font-semibold">{ui("Purchase payments")}</h2><p className="text-xs text-slate-500">{ui("Posted payments update cash and the bill balance. Older payment requests and cheque signatures remain available here.")}</p>
          <DataTable columns={paymentColumns} data={payments.filter(v=>textMatch(v,term,['payment_number','party_name','reference']))} emptyMessage={ui("No supplier payment requests.")}/></>}
        </>}
      </>}
    </>}
    {['orders','receiving'].includes(section)&&(orderId||compose)&&<PurchaseOrderDialog key={(orderId || 'new')+':'+(compose || '')} orderId={orderId || undefined} compose={compose} onClose={close} onSaved={load} onOpenOrder={id=>navigate({section:'orders',order:id})} openSupplier={(supplier,supplierTab)=>navigate({section:'suppliers',supplier,supplierTab})}/>}
    {billSummary&&<SupplierBillSummary bill={billSummary} onClose={()=>setBillSummary(null)} onSaved={load}/>}
    {bill&&<PurchaseBillDialog bill={bill} onClose={()=>setBill(null)} onSaved={()=>{setBill(null);load();}}/>}
    {rejection&&<Dialog open onOpenChange={v=>{if(!v&&!busy)setRejection(null);}}><DialogContent><DialogHeader><DialogTitle>{ui("Refuse ")}{rejection.payment_number}</DialogTitle><DialogDescription>{ui("The request will remain in the purchase history. No money will be moved.")}</DialogDescription></DialogHeader><label className="block text-sm">{ui("Reason")}<Input aria-label={ui("Payment refusal reason")} disabled={!!busy} value={reason} onChange={e=>setReason(e.target.value)}/></label><Button variant="destructive" disabled={!!busy} onClick={()=>action(rejection.id,()=>rejectCashDisbursement({payment:rejection,reason}),'Payment refused')}>{ui("Confirm refusal")}</Button></DialogContent></Dialog>}
  </div>;
}
