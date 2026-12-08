import React,{useEffect,useState} from 'react';
import {ChevronRight,Save,SlidersHorizontal} from 'lucide-react';
import {erp} from '@/api/erpClient';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {dateRangeQuery} from '@/lib/record-period-query';
import {ui,uiMessage} from '@/lib/i18n';
import {formatDate,formatQuantity,formatXAF} from '@/lib/formatters';
import FinishedGoodsMargin from './FinishedGoodsMargin';
import {isAssemblyInventoryType} from '@/lib/item-types';
import {stockUnit} from '@/lib/item-units';
import {useNavigate} from '@/lib/router';
import ProductThumb from '@/components/shared/ProductThumb';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

function ItemMovementHistory({productId}){
  const [period,setPeriod]=useState({from:'',to:''}),[page,setPage]=useState(0),[retry,setRetry]=useState(0);
  const [result,setResult]=useState(null);
  const key=[productId,period.from,period.to,page,retry].join('|'),size=10;
  useEffect(()=>{
    let active=true;
    const query={product_id:productId};
    if(period.from||period.to)query.movement_date=dateRangeQuery(period);
    erp.entities.StockMovement.filter(query,'-movement_date',size+1,page*size)
      .then(rows=>{if(active)setResult({key,rows});})
      .catch(error=>{if(active)setResult({key,error:error.message});});
    return ()=>{active=false;};
  },[key,page,period,productId]);
  const loaded=result?.key===key, movements=loaded?result.rows?.slice(0,size)||[]:[];
  return <section className="space-y-2"><h3 className="text-xs font-bold uppercase tracking-wide text-primary">{ui('Stock movements')}</h3>
    <AccountingPeriodPicker {...period} allowOpen onChange={range=>{setPage(0);setPeriod(range);}}/>
    <div className="divide-y rounded-[22px] border bg-white">
      {!loaded?<p role="status" className="p-4 text-sm">{ui('Loading...')}</p>:result.error?<p role="alert" className="p-4 text-sm">{uiMessage(result.error)} <Button variant="outline" onClick={()=>setRetry(value=>value+1)}>{ui('Retry')}</Button></p>:
        <>{movements.map(m=><div key={m.id} className="flex items-start gap-3 p-3 text-xs"><time className="text-slate-500">{formatDate(m.movement_date)}</time><span className="min-w-0 flex-1">{ui((m.movement_type||'Movement').replaceAll('_',' '))}<span className="mt-1 block text-slate-500">{m.reference||m.reference_number||m.reason}</span></span><strong className="tabular-nums">{formatQuantity(m.quantity)}</strong></div>)}{!movements.length&&<p className="p-4 text-sm text-slate-500">{ui('No records found')}</p>}</>}
    </div>
    {(page>0||loaded&&result.rows?.length>size)&&<div className="flex justify-between gap-2"><Button variant="outline" disabled={!page||!loaded} onClick={()=>setPage(page-1)}>{ui('Previous')}</Button><Button variant="outline" disabled={!loaded||!(result.rows?.length>size)} onClick={()=>setPage(page+1)}>{ui('Next')}</Button></div>}
  </section>;
}

// Sleek Fiche article with live prices, lots and stock ledger entries.
export default function MobileItemOverview({item,form,set,cost,margin,quantity,stockLoading,stockError,saving,onSave,onSettings,readOnly}){
  const navigate=useNavigate();
  const [lots,setLots]=useState([]),[error,setError]=useState('');
  useEffect(()=>{let active=true;setError('');erp.entities.StockBalance.filter({product_id:item.id}).then(stock=>{if(active)setLots(stock.filter(row=>Number(row.quantity)>0));}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[item.id]);
  const assembly=isAssemblyInventoryType(item.inventory_type);
  const price=Number(form.selling_price)||0,basis=Number(cost)||0;
  const otherMargin=!assembly&&price>0?(price-basis)/price*100:null;
  return <div data-sleek-screen="item-detail" className="space-y-5 pb-28"><section className="flex items-center gap-3 rounded-[22px] border bg-white p-4"><ProductThumb product={form} size={68}/><div className="min-w-0"><h2 className="text-base font-bold">{form.name}</h2><p className="mt-1 text-xs text-slate-500">{[form.product_family,form.size,form.flavor].filter(Boolean).join(' · ')}</p><p className="mt-1 text-xs text-slate-500">{ui('Stock unit')}: {stockUnit(form)}</p><p className="mt-2 text-sm font-semibold text-primary">{stockLoading||stockError?'—':formatQuantity(quantity)} {ui('in stock')}</p>{stockError&&<p className="text-xs text-red-700">{stockError}</p>}</div></section><section className="space-y-3"><h3 className="text-xs font-bold uppercase tracking-wide text-primary">{ui('Pricing')}</h3>
    {assembly ? <FinishedGoodsMargin value={margin} sellingPrice={form.selling_price}/> : <div className="grid grid-cols-3 gap-2 rounded-xl border border-border bg-secondary p-4">{[[ui('Cost'),formatXAF(basis)],[ui('Selling price'),formatXAF(price)],[ui('Gross margin'),otherMargin==null?'—':otherMargin.toFixed(1)+'%']].map(([label,value])=><div key={label} className="min-w-0"><p className="text-[10px] text-slate-500">{label}</p><p className="mt-1 break-words text-sm font-bold tabular-nums">{value}</p></div>)}</div>}
    <div className="grid grid-cols-2 gap-3"><label className="text-xs text-slate-500">{ui(assembly?'Component cost':'Purchase price')}<Input aria-label={ui('Item cost')} type="number" min="0" step="any" className="mt-1" value={assembly?basis:form.purchase_price} readOnly={assembly||readOnly} disabled={saving} onChange={e=>set('purchase_price',e.target.value)}/></label><label className="text-xs text-slate-500">{ui('Selling price')}<Input aria-label={ui('Item selling price')} type="number" min="0" step="0.01" className="mt-1" value={form.selling_price} disabled={saving||readOnly||!assembly} onChange={e=>set('selling_price',e.target.value)}/></label></div><p className="rounded-lg border-l-4 border-primary bg-white p-3 text-xs text-slate-600">{ui(assembly?'Component cost is calculated from the assembly. Change its components to update the estimate.':'Price and unit changes keep the existing stock history and save controls.')}</p></section><section><h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-primary">{ui('Stock lots')}</h3><div className="divide-y rounded-[22px] border bg-white">{lots.map(lot=><button type="button" key={lot.id} onClick={()=>navigate('/traceability?batch='+encodeURIComponent(lot.lot_number||lot.batch_number||'')+'&product='+encodeURIComponent(item.id))} className="flex min-h-16 w-full items-center gap-3 p-3 text-left"><div className="min-w-0 flex-1"><p className="text-sm font-semibold">{lot.lot_number||lot.batch_number||ui('No lot label')}</p><p className="mt-1 text-xs text-slate-500">{lot.expiry_date?ui('Expiry')+' '+formatDate(lot.expiry_date):ui('No expiry recorded')} · {ui(lot.qc_status||'approved')}</p></div><strong className="text-sm tabular-nums">{formatQuantity(lot.quantity)}</strong><ChevronRight size={16}/></button>)}{!lots.length&&<p className="p-4 text-sm text-slate-500">{ui('No stock lots match this view.')}</p>}</div></section><ItemMovementHistory key={item.id} productId={item.id}/>{error&&<p role="alert" className="text-xs text-red-700">{uiMessage(error)}</p>}<div data-mobile-action-bar className="fixed inset-x-0 bottom-[calc(64px_+_env(safe-area-inset-bottom))] z-30 grid grid-cols-2 gap-3 border-t border-border bg-card px-5 py-3 shadow-sm [&>button]:h-auto [&>button]:min-h-14 [&>button]:whitespace-normal [&>button]:px-2"><Button variant="outline" onClick={onSettings}><SlidersHorizontal size={17} className="mr-1"/>{ui('All item settings')}</Button><Button onClick={onSave} disabled={saving||readOnly}><Save size={17} className="mr-1"/>{ui(saving?'Saving...':'Save prices')}</Button></div></div>;
}
