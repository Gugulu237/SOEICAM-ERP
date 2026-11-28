'use client';

import React, {useEffect, useRef, useState} from 'react';
import {CheckCircle2, PackageCheck, Trash2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {Input} from '@/components/ui/input';
import {invokeFieldOps} from '@/lib/field-ops';
import {formatAccountingXAF} from '@/lib/formatters';
import {uiMessage} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {Link} from '@/lib/router';

const selectStyle='mt-1 h-11 w-full min-w-0 rounded-md border bg-white px-3 text-sm';
const whole=(s,min,max)=>s!=null&&String(s).trim()!==''&&Number.isSafeInteger(Number(s))&&Number(s)>=min&&Number(s)<=Math.min(1e8,max);
const cap=(qty,pack)=>Math.max(0,Math.floor(Number(pack.per_unit)*Number(qty)+1e-9));
const readyPacks=product=>(product?.packaging||[]).filter(p=>p.can_recover!==false);
const pointLabel=p=>p?.location_id&&p.customer_name&&p.name!==p.customer_name?p.customer_name+' / '+p.name:p?.name;
const normalize=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
async function call(body) {
  const {data}=await invokeFieldOps(body);
  if(!data||data.error)throw new Error(data?.error||'The receipt service did not return a result.');
  return data;
}
function Step({n,title,children}) {
  return <section className="space-y-3 rounded-xl border bg-white p-3 sm:p-4">
    <h3 className="flex items-center gap-2 text-sm font-semibold"><span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-bold text-primary">{n}</span>{title}</h3>
    {children}
  </section>;
}
function Count({label,value,onChange,min,max,invalid,describedBy}) {
  return <label className="block min-w-0 text-sm">{label}
    <Input aria-label={label} aria-invalid={invalid||undefined} aria-describedby={describedBy} type="number" inputMode="numeric"
      min={min} max={max} step="1" value={value} placeholder="0" onChange={e=>onChange(e.target.value)}
      className="mt-1 h-11 w-28 max-w-full tabular-nums"/>
  </label>;
}
export default function OutletExpiryReceiptForm({onClose,onSaved}) {
  const lang=useLocaleRender(),t=(en,fr)=>lang==='fr'?fr:en;
  const [pointKey,setPointKey]=useState(''),[pointSearch,setPointSearch]=useState(''),[pointList,setPointList]=useState([]);
  const [workspace,setWorkspace]=useState(null),[reload,setReload]=useState(0),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState('');
  const [rows,setRows]=useState([]),[warehouse,setWarehouse]=useState(''),[reference,setReference]=useState(''),[review,setReview]=useState(false);
  const [busy,setBusy]=useState(false),[saveError,setSaveError]=useState(''),[receipt,setReceipt]=useState(null);
  const [pointChange,setPointChange]=useState(null);
  const pending=useRef(null),lock=useRef(false);
  const frozen=busy||Boolean(pending.current)||Boolean(receipt);
  useEffect(()=>{
    let active=true;setLoading(true);setLoadError('');
    call({action:'outletExpiryWorkspace',...(pointKey?{pointKey}:{})}).then(value=>{
      if(!active)return;
      setPointList(value.points);setWorkspace({key:pointKey,value});
      setWarehouse(previous=>value.locations.some(w=>w.id===previous)?previous:value.default_warehouse_id||'');
    }).catch(e=>{if(active)setLoadError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[pointKey,reload]);
  const data=workspace?.key===pointKey&&!loading&&!loadError?workspace.value:null;
  const point=pointList.find(p=>p.key===pointKey),products=data?.products||[],locations=data?.locations||[];
  const indexed=new Map(products.map(p=>[p.id,p]));
  const listed=pointList.filter(p=>p.key===pointKey||normalize([p.name,p.customer_name].join(' ')).includes(normalize(pointSearch)));
  const entered=rows.map(row=>({...row,product:indexed.get(row.id)}));
  const available=products.filter(p=>!rows.some(r=>r.id===p.id)&&Number(p.available_quantity)>=1);
  const recoverQty=row=>readyPacks(row.product).reduce((sum,p)=>sum+(Number(row.counts[p.product_id])||0),0);
  const returned=entered.reduce((s,r)=>s+(Number(r.qty)||0),0),recovered=entered.reduce((s,r)=>s+recoverQty(r),0);
  const destination=locations.find(l=>l.id===warehouse);
  const ready=Boolean(data?.date&&point&&rows.length&&rows.length<=50&&(!recovered||destination)&&entered.every(row=>
    row.product&&whole(row.qty,1,row.product.available_quantity)&&
    (readyPacks(row.product).length?readyPacks(row.product).every(pack=>whole(row.counts[pack.product_id],0,cap(row.qty,pack))):row.none)
  ));
  const editRow=(id,update)=>{if(lock.current||pending.current||review)return;setRows(list=>list.map(row=>row.id===id?update(row):row));setSaveError('');};
  function choosePoint(key) {
    setPointKey(key);setRows([]);setWarehouse('');setReview(false);setReference('');setSaveError('');setPointChange(null);setPointSearch('');
  }
  function addProduct(id) {
    if(lock.current||pending.current||review||!available.some(p=>p.id===id)||rows.length>=50)return;
    setRows(list=>list.some(r=>r.id===id)?list:[...list,{id,qty:'1',counts:{},none:false}]);setSaveError('');
  }
  function noPackaging(){
    if(frozen||review)return;setRows(list=>list.map(row=>({...row,none:true,counts:Object.fromEntries(readyPacks(indexed.get(row.id)).map(p=>[p.product_id,'0']))})));
  }
  async function post(){
    if(lock.current||receipt||(!pending.current&&(!ready||!review)))return;
    const body=pending.current||{action:'recordOutletExpiryReceipt',requestKey:crypto.randomUUID(),
      customerId:point.customer_id,locationId:point.location_id||'',warehouseId:recovered?warehouse:'',date:data.date,reference:reference.trim(),
      usableConfirmed:recovered>0,lines:entered.map(row=>({product_id:row.id,quantity:Number(row.qty),
        recovered:readyPacks(row.product).filter(p=>Number(row.counts[p.product_id])>0).map(p=>({product_id:p.product_id,quantity:Number(row.counts[p.product_id])}))}))};
    pending.current=body;lock.current=true;setBusy(true);setSaveError('');
    let record;
    try{
      const value=await call(body);
      if(!value.record?.id)throw Error(t('The receipt could not be confirmed.','La réception n’a pas pu être confirmée.'));
      record=value.record;pending.current=null;setReceipt(record);
    }catch(e){
      // A network/server failure can follow a successful commit: replay the exact payload.
      // A validation rejection allows correction while keeping entered quantities.
      if([400,403,404,422].includes(e.status)){pending.current=null;setReview(false);setReload(n=>n+1);}
      setSaveError(e.message);
    }finally{lock.current=false;setBusy(false);}
    if(record)onSaved?.(record);
  }
  const maybeClose=()=>{if(!lock.current)onClose?.();};
  const unresolved=Boolean(saveError&&pending.current);
  return <Dialog open onOpenChange={open=>{if(!open)maybeClose();}}>
    <DialogContent className="max-w-2xl" onEscapeKeyDown={e=>{if(lock.current)e.preventDefault();}} onPointerDownOutside={e=>{if(lock.current)e.preventDefault();}}>
      <DialogHeader>
        <DialogTitle>{receipt?t('Expired return recorded','Retour de périmés enregistré'):review?t('Review this return','Vérifier ce retour'):t('Receive expired products','Réceptionner des produits périmés')}</DialogTitle>
        <DialogDescription>{receipt?t('Receipt saved to inventory history.','La réception figure dans l’historique du stock.'):t('Collect expired stock from a sales point. Only usable packaging goes back into inventory.','Enregistrez les périmés collectés au point de vente. Seuls les emballages réutilisables rentrent en stock.')}</DialogDescription>
      </DialogHeader>
      {receipt?<div role="status" className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
        <p className="flex items-center gap-2 font-semibold text-emerald-900"><CheckCircle2 size={20} aria-hidden/>{receipt.reference||t('Return received','Retour réceptionné')}</p>
        <p className="text-sm">{pointLabel(point)} · {receipt.date}</p>
        {Array.isArray(receipt.lines)&&<p className="text-sm"><strong>{receipt.lines.reduce((s,l)=>s+l.quantity,0)}</strong> {t('expired units','unité(s) périmée(s)')} · <strong>{receipt.lines.reduce((s,l)=>s+(l.recovered||[]).reduce((n,p)=>n+p.quantity,0),0)}</strong> {t('reusable packages','emballage(s) réutilisable(s)')}{receipt.warehouse_name&&' → '+receipt.warehouse_name}</p>}
        <dl className="space-y-1 text-sm">{[
          [t('Original production cost','Coût de production initial'),receipt.original_cost],
          [t('Packaging added to inventory','Emballages remis en stock'),receipt.recovered_value],
          [t('Expired Loss expense','Charge de perte sur périmés'),receipt.expired_loss],
        ].map(([label,v])=><div key={label} className="flex justify-between gap-4"><dt>{label}</dt><dd className="font-semibold">{formatAccountingXAF(v)}</dd></div>)}</dl>
        {receipt.journal_id&&<Link className="text-sm font-medium underline" to={'/accounting/journals/'+encodeURIComponent(receipt.journal_id)}>{t('View journal','Voir l’écriture')} {receipt.journal_number}</Link>}
      </div>:<>
        {!review&&<Step n="1" title={t('Sales point','Point de vente')}>
          {pointList.length>12&&!pointKey&&<Input type="search" aria-label={t('Search sales points','Rechercher un point de vente')} placeholder={t('Search by outlet or branch','Rechercher un point de vente ou une agence')} value={pointSearch} onChange={e=>setPointSearch(e.target.value)}/>}
          <select aria-label={t('Sales point','Point de vente')} className={selectStyle} value={pointKey} disabled={frozen||!pointList.length}
            onChange={e=>{const key=e.target.value;if(rows.length)setPointChange(key);else choosePoint(key);}}>
            <option value="">{t('Choose the outlet or branch','Choisir le point de vente ou l’agence')}</option>
            {listed.map(p=><option key={p.key} value={p.key}>{pointLabel(p)}</option>)}
          </select>
          {pointChange!==null&&<div className="rounded-lg bg-amber-50 p-3 text-sm"><p>{t('Changing the sales point clears the products on this return.','Changer le point de vente efface les produits de ce retour.')}</p>
            <div className="mt-2 flex gap-2"><Button type="button" size="sm" variant="outline" onClick={()=>setPointChange(null)}>{t('Keep this point','Garder ce point')}</Button><Button type="button" size="sm" onClick={()=>choosePoint(pointChange)}>{t('Change point','Changer de point')}</Button></div></div>}
          {!loading&&!loadError&&!pointList.length&&<p className="text-sm text-slate-600">{t('No sales points are available.','Aucun point de vente disponible.')}</p>}
        </Step>}
        {loading&&<p role="status" className="text-sm text-slate-600">{t('Loading receipt details…','Chargement des informations de réception…')}</p>}
        {loadError&&<div role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{uiMessage(loadError)}
          <Button type="button" variant="outline" onClick={()=>setReload(n=>n+1)}>{t('Retry','Réessayer')}</Button></div>}
        {data&&point&&!review&&<fieldset disabled={frozen||pointChange!==null} className="min-w-0 space-y-3">
          <Step n="2" title={t('Returned products','Produits retournés')}>
            <select aria-label={t('Add a returned product','Ajouter un produit retourné')} className={selectStyle} value="" onChange={e=>addProduct(e.target.value)} disabled={!available.length||rows.length>=50}>
              <option value="">{t('Add a product','Ajouter un produit')}</option>
              {available.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {!products.length&&<p className="text-sm text-slate-600">{t('No units from recorded deliveries remain available to return at this point.','Aucune unité des livraisons enregistrées à ce point ne reste disponible pour un retour.')}</p>}
            {products.filter(p=>Number(p.available_quantity)<1&&p.cost_issue).map(p=><p key={p.id} className="text-xs text-amber-800"><strong>{p.name}</strong> · {uiMessage(p.cost_issue)}</p>)}
            {entered.map(row=><div key={row.id} className="grid min-w-0 grid-cols-[1fr_auto] gap-x-3 gap-y-2 border-t pt-3">
              <div className="min-w-0"><p className="break-words text-sm font-semibold">{row.product?.name||row.id}</p>
                <p className="text-xs text-slate-500">{t('Available to return','Disponibles pour retour')} : {row.product?.available_quantity??0}</p>
                {row.product?.cost_issue&&<p className="text-xs text-amber-800">{uiMessage(row.product.cost_issue)}</p>}</div>
              <Button type="button" variant="ghost" size="icon" aria-label={t('Remove ','Retirer ')+(row.product?.name||row.id)} onClick={()=>setRows(list=>list.filter(r=>r.id!==row.id))}><Trash2 size={16} aria-hidden/></Button>
              <Count label={t('Expired units: ','Unités périmées : ')+(row.product?.name||row.id)} min={1} max={row.product?.available_quantity||0} value={row.qty}
                invalid={!whole(row.qty,1,row.product?.available_quantity||0)} onChange={s=>editRow(row.id,r=>({...r,qty:s}))}/>
            </div>)}
          </Step>
          {!!rows.length&&<Step n="3" title={t('Reusable packaging counted','Emballages réutilisables comptés')}>
            <p className="text-sm text-slate-600">{t('Count only clean cups or packages ready to use again. Enter 0 if none were recovered.','Comptez uniquement les pots ou emballages propres et prêts à être réutilisés. Saisissez 0 si aucun n’a été récupéré.')}</p>
            <Button type="button" size="sm" variant="outline" onClick={noPackaging}>{t('No packaging recovered','Aucun emballage récupéré')}</Button>
            {entered.map(row=>{
              const options=readyPacks(row.product);
              return <div key={row.id} className="space-y-2 border-t pt-3"><p className="text-sm font-semibold">{row.product?.name||row.id}</p>
                {row.product?.packagingIssue&&<p className="text-xs text-amber-800">{uiMessage(row.product.packagingIssue)}</p>}
                {(row.product?.packaging||[]).filter(p=>p.can_recover===false).map(p=><p key={p.product_id} className="text-xs text-amber-800">{p.product_name} · {t('Check the item’s recovery cost before receiving it.','Vérifiez le coût de récupération de cet article avant de le réceptionner.')}</p>)}
                {!options.length&&<div className="space-y-2 text-sm text-slate-600">
                  <p>{t('No packaging can be received for this product with its current setup.','Le paramétrage actuel ne permet pas de réceptionner des emballages pour ce produit.')}</p>
                  <label className="flex items-center gap-2"><input type="checkbox" aria-label={t('No packaging received for ','Aucun emballage reçu pour ')+(row.product?.name||row.id)} checked={row.none} onChange={e=>{const checked=e.target.checked;editRow(row.id,r=>({...r,none:checked}));}}/>{t('I received no reusable packaging for this product.','Je n’ai reçu aucun emballage réutilisable pour ce produit.')}</label>
                </div>}
                {options.map(pack=>{
                  const max=cap(row.qty,pack),value=row.counts[pack.product_id]??'',hint='cap-'+row.id+'-'+pack.product_id;
                  return <div key={pack.product_id} className="flex flex-wrap items-end justify-between gap-2">
                    <Count label={pack.product_name+' · '+(row.product?.name||'')} min={0} max={max} value={value} invalid={value!==''&&!whole(value,0,max)} describedBy={hint}
                      onChange={s=>editRow(row.id,r=>({...r,none:false,counts:{...r.counts,[pack.product_id]:s}}))}/>
                    <p id={hint} className="pb-2 text-xs text-slate-500">{t('Maximum','Maximum')} : {max}</p>
                  </div>;
                })}
              </div>;
            })}
            {recovered>0&&<label className="block text-sm font-medium">{t('Receive packaging into','Destination des emballages')}
              <select aria-label={t('Packaging warehouse','Magasin des emballages')} className={selectStyle} value={warehouse} onChange={e=>setWarehouse(e.target.value)}>
                <option value="">{t('Choose a warehouse','Choisir un magasin')}</option>{locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
              {!locations.length&&<span className="mt-1 block text-xs text-amber-800">{t('Configure a packaging warehouse before receiving these items.','Paramétrez un magasin d’emballages pour réceptionner ces articles.')}</span>}
            </label>}
          </Step>}
          {!!rows.length&&<label className="block text-sm">{t('Paper receipt reference (optional)','Référence du reçu papier (facultatif)')}
            <Input aria-label={t('Paper receipt reference','Référence du reçu papier')} className="mt-1 h-11" maxLength={120} value={reference} onChange={e=>setReference(e.target.value)}/></label>}
        </fieldset>}
        {review&&data&&<div className="space-y-3 rounded-xl border bg-slate-50 p-4">
          <div className="flex items-center gap-2"><PackageCheck className="shrink-0 text-primary" size={20} aria-hidden/><div><p className="text-xs text-slate-500">{data.date}</p><h3 className="font-semibold">{pointLabel(point)}</h3></div></div>
          {reference.trim()&&<p className="break-words text-sm">{reference.trim()}</p>}
          <ul className="divide-y border-y text-sm">{entered.map(row=><li className="py-2" key={row.id}>
            <p className="flex justify-between gap-3"><strong>{row.product?.name}</strong><span className="tabular-nums">{row.qty}</span></p>
            {readyPacks(row.product).filter(p=>Number(row.counts[p.product_id])>0).map(p=><p key={p.product_id} className="text-slate-600">{p.product_name} · {row.counts[p.product_id]} {t('recovered','récupéré(s)')}</p>)}
          </li>)}</ul>
          <p className="text-sm"><strong>{returned}</strong> {t('expired units','unité(s) périmée(s)')} · <strong>{recovered}</strong> {t('reusable packages','emballage(s) réutilisable(s)')}{recovered>0&&destination?' → '+destination.name:''}</p>
          <p className="text-xs leading-relaxed text-slate-600">{t('Expired Loss is the original production cost less the value of the recovered packaging. These sold products do not return to finished stock.','La perte sur périmés correspond au coût de production initial moins la valeur des emballages récupérés. Les produits déjà vendus ne rentrent pas dans le stock de produits finis.')}</p>
        </div>}
        {saveError&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{uiMessage(saveError)}{unresolved&&' '+t('Retry this receipt, or check receipt history before starting another return.','Réessayez cette réception ou vérifiez l’historique avant de saisir un autre retour.')}</p>}
      </>}
      <DialogFooter>
        {receipt?<Button type="button" onClick={maybeClose}>{t('Done','Terminer')}</Button>:<>
          {review&&!unresolved?<Button type="button" variant="outline" disabled={busy} onClick={()=>setReview(false)}>{t('Edit counts','Modifier les quantités')}</Button>:<Button type="button" variant="outline" disabled={busy} onClick={maybeClose}>{t('Close','Fermer')}</Button>}
          {review?<Button type="button" disabled={busy||(!unresolved&&!ready)} onClick={post}>{busy?t('Recording…','Enregistrement…'):unresolved?t('Retry this receipt','Réessayer cette réception'):recovered>0?t('Confirm return and receive packaging','Confirmer le retour et les emballages'):t('Confirm return','Confirmer le retour')}</Button>:
            <Button type="button" disabled={!ready||frozen||pointChange!==null} onClick={()=>{if(ready&&!frozen)setReview(true);}}>{t('Review return','Vérifier le retour')}</Button>}
        </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
