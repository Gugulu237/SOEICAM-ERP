'use client';

import React, {useEffect, useRef, useState} from 'react';
import {CheckCircle2, PackageCheck} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {Input} from '@/components/ui/input';
import {invokeFieldOps} from '@/lib/field-ops';
import {formatAccountingXAF} from '@/lib/formatters';
import {ui, uiMessage} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {Link} from '@/lib/router';
import OutletExpiryPointPicker from './OutletExpiryPointPicker';
import OutletExpiryProductGrid from './OutletExpiryProductGrid';

const selectStyle='mt-1 h-11 w-full min-w-0 rounded-md border bg-white px-3 text-sm';
const whole=(s,min,max)=>s!=null&&String(s).trim()!==''&&Number.isSafeInteger(Number(s))&&Number(s)>=min&&Number(s)<=Math.min(1e8,max);
const cap=(qty,pack)=>Math.max(0,Math.floor(Number(pack.per_unit)*Number(qty)+1e-9));
const readyPacks=product=>(product?.packaging||[]).filter(p=>p.can_recover!==false);
const pointLabel = point => {
  const customer = point?.group_name || point?.customer_name;
  return customer && point.name !== customer ? customer + ' / ' + point.name : point?.name;
};
async function call(body) {
  const {data}=await invokeFieldOps(body);
  if(!data||data.error)throw new Error(data?.error||'The receipt service did not return a result.');
  return data;
}
function Step({n,title,children,sectionRef}) {
  return <section ref={sectionRef} tabIndex={sectionRef?-1:undefined} className="min-w-0 scroll-mt-2 space-y-3 rounded-xl border bg-white p-3 sm:p-4">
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
  const [selection,setSelection]=useState({groupId:'',pointKey:''});
  const {groupId,pointKey}=selection;
  const [pointList,setPointList]=useState([]);
  const [workspace,setWorkspace]=useState(null),[reload,setReload]=useState(0),[loading,setLoading]=useState(true),[loadError,setLoadError]=useState('');
  const [rows,setRows]=useState([]),[warehouse,setWarehouse]=useState(''),[reference,setReference]=useState(''),[review,setReview]=useState(false);
  const [replacementMode,setReplacementMode]=useState('all');
  const [busy,setBusy]=useState(false),[saveError,setSaveError]=useState(''),[receipt,setReceipt]=useState(null);
  const [pointChange,setPointChange]=useState(null);
  const pending=useRef(null),lock=useRef(false),packagingSection=useRef(null),directory=useRef(null);
  const frozen=busy||Boolean(pending.current)||Boolean(receipt);
  useEffect(()=>{
    if(!pointKey && directory.current){
      setWorkspace({key:'',value:directory.current});
      setLoading(false);
      setLoadError('');
      return;
    }
    let active=true;setLoading(true);setLoadError('');
    call({action:'outletExpiryWorkspace',...(pointKey?{pointKey,pointDetailsOnly:true}:{})}).then(value=>{
      if(!active)return;
      if(!pointKey){
        directory.current=value;
        setPointList(value.points);
      }
      setWorkspace({key:pointKey,value});
      setWarehouse(previous=>value.locations.some(w=>w.id===previous)?previous:value.default_warehouse_id||'');
    }).catch(e=>{if(active)setLoadError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[pointKey,reload]);
  const data=workspace?.key===pointKey&&!loading&&!loadError?workspace.value:null;
  const point=pointList.find(p=>p.key===pointKey),products=data?.products||[],locations=data?.locations||[];
  const indexed=new Map(products.map(p=>[p.id,p]));
  const entered=rows.map(row=>({...row,product:indexed.get(row.id)}));
  const recoverQty=row=>readyPacks(row.product).reduce((sum,p)=>sum+(Number(row.counts[p.product_id])||0),0);
  const dueQty=row=>replacementMode==='none'?0:replacementMode==='custom'?(row.due??row.qty):row.qty;
  const returned=entered.reduce((s,r)=>s+(Number(r.qty)||0),0),recovered=entered.reduce((s,r)=>s+recoverQty(r),0);
  const destination=locations.find(l=>l.id===warehouse);
  const validReturns=entered.every(row=>row.product&&whole(row.qty,1,row.product.available_quantity));
  const validPackaging=(!recovered||destination)&&entered.every(row=>
    readyPacks(row.product).length?readyPacks(row.product).every(pack=>whole(row.counts[pack.product_id],0,cap(row.qty,pack))):row.none);
  const ready=Boolean(data?.date&&point&&rows.length&&rows.length<=50&&validReturns&&validPackaging&&entered.every(row=>whole(dueQty(row),0,Number(row.qty))));
  const needsPackaging = !validPackaging && !pointChange && rows.length>0 && validReturns;
  const editRow=(id,update)=>{if(lock.current||pending.current||review)return;setRows(list=>list.map(row=>row.id===id?update(row):row));setSaveError('');};
  function choosePoint(next) {
    setSelection(next);
    setRows([]);
    setReplacementMode('all');
    setWarehouse('');
    setReference('');
    setSaveError('');
    setPointChange(null);
  }
  function selectPoint(next) {
    if(frozen||review||pointChange || (next.groupId===groupId && next.pointKey===pointKey))return;
    if(rows.length) setPointChange(next);
    else choosePoint(next);
  }
  function setReturnedQuantity(id,raw) {
    if(lock.current||pending.current||review||pointChange)return;
    const quantity=String(raw??'').trim();
    setRows(current=>{
      if(!quantity || Number(quantity)===0) return current.filter(row=>row.id!==id);
      if(current.some(row=>row.id===id)) return current.map(row=>row.id===id?{...row,qty:quantity}:row);
      const product=indexed.get(id);
      if(current.length>=50 || !(product?.available_quantity>=1)) return current;
      return [...current,{id,name:product.name,qty:quantity,counts:{},none:false}];
    });
    setSaveError('');
  }
  function noPackaging(){
    if(frozen||review)return;setRows(list=>list.map(row=>({...row,none:true,counts:Object.fromEntries(readyPacks(indexed.get(row.id)).map(p=>[p.product_id,'0']))})));
  }
  async function post(){
    if(lock.current||receipt||(!pending.current&&(!ready||!review)))return;
    const body=pending.current||{action:'recordOutletExpiryReceipt',requestKey:crypto.randomUUID(),
      customerId:point.customer_id,locationId:point.location_id||'',warehouseId:recovered?warehouse:'',date:data.date,reference:reference.trim(),
      usableConfirmed:recovered>0,lines:entered.map(row=>({product_id:row.id,quantity:Number(row.qty),replacement_due_quantity:Number(dueQty(row)),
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
    <DialogContent className={review||receipt?"max-w-2xl":"max-w-5xl"} onEscapeKeyDown={e=>{if(lock.current)e.preventDefault();}} onPointerDownOutside={e=>{if(lock.current)e.preventDefault();}}>
      <DialogHeader>
        <DialogTitle>{receipt?t('Expired return recorded','Retour de périmés enregistré'):review?t('Review this return','Vérifier ce retour'):ui('Collect Returns')}</DialogTitle>
        <DialogDescription>{receipt?t('Receipt saved to inventory history.','La réception figure dans l’historique du stock.'):t('Collect expired stock from a sales point. Only usable packaging goes back into inventory.','Enregistrez les périmés collectés au point de vente. Seuls les emballages réutilisables rentrent en stock.')}</DialogDescription>
      </DialogHeader>
      {receipt?<div role="status" className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
        <p className="flex items-center gap-2 font-semibold text-emerald-900"><CheckCircle2 size={20} aria-hidden/>{receipt.reference||t('Return received','Retour réceptionné')}</p>
        <p className="text-sm">{pointLabel(point)} · {receipt.date}</p>
        {Array.isArray(receipt.lines)&&<p className="text-sm"><strong>{receipt.lines.reduce((s,l)=>s+l.quantity,0)}</strong> {t('expired units','unité(s) périmée(s)')} · <strong>{receipt.lines.reduce((s,l)=>s+(l.recovered||[]).reduce((n,p)=>n+p.quantity,0),0)}</strong> {t('reusable packages','emballage(s) réutilisable(s)')}{receipt.warehouse_name&&' → '+receipt.warehouse_name}</p>}
        {receipt.lines?.every(line=>line.replacement_due_quantity!=null)&&<p className="text-sm font-medium">
          {t('Replacements owed at collection','Unités à remplacer à la collecte')} · {receipt.lines.reduce((total,line)=>total+line.replacement_due_quantity,0)}
        </p>}
        <dl className="space-y-1 text-sm">{[
          [t('Original production cost','Coût de production initial'),receipt.original_cost],
          [t('Packaging added to inventory','Emballages remis en stock'),receipt.recovered_value],
          [t('Expired Loss expense','Charge de perte sur périmés'),receipt.expired_loss],
        ].map(([label,v])=><div key={label} className="flex justify-between gap-4"><dt>{label}</dt><dd className="font-semibold">{formatAccountingXAF(v)}</dd></div>)}</dl>
        {receipt.journal_id&&<Link className="text-sm font-medium underline" to={'/accounting/journals/'+encodeURIComponent(receipt.journal_id)}>{t('View journal','Voir l’écriture')} {receipt.journal_number}</Link>}
      </div>:<>
        {!review&&<Step n="1" title={t('Sales point','Point de vente')}>
          <OutletExpiryPointPicker points={pointList} groupId={groupId} pointKey={pointKey}
            disabled={frozen||pointChange!==null||!pointList.length} onSelect={selectPoint}/>
          {pointChange!==null&&<div className="rounded-lg bg-amber-50 p-3 text-sm"><p>{t('Changing the sales point clears the products on this return.','Changer le point de vente efface les produits de ce retour.')}</p>
            <div className="mt-2 flex gap-2"><Button type="button" size="sm" variant="outline" onClick={()=>setPointChange(null)}>{t('Keep this point','Garder ce point')}</Button><Button type="button" size="sm" onClick={()=>choosePoint(pointChange)}>{t('Change point','Changer de point')}</Button></div></div>}
          {!loading&&!loadError&&!pointList.length&&<p className="text-sm text-slate-600">{t('No sales points are available.','Aucun point de vente disponible.')}</p>}
        </Step>}
        {loading&&<p role="status" className="text-sm text-slate-600">{t('Loading receipt details…','Chargement des informations de réception…')}</p>}
        {loadError&&<div role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{uiMessage(loadError)}
          <Button type="button" variant="outline" onClick={()=>setReload(n=>n+1)}>{t('Retry','Réessayer')}</Button></div>}
        {data&&point&&!review&&<fieldset disabled={frozen||pointChange!==null} className="min-w-0 space-y-3">
          <Step n="2" title={t('Returned products','Produits retournés')}>
            <OutletExpiryProductGrid products={products} rows={rows} onQuantityChange={setReturnedQuantity} disabled={frozen||pointChange!==null}/>
            {entered.filter(row=>!row.product).map(row=><div key={row.id} role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-amber-50 p-3 text-sm">
              <span>{t('This item is no longer available at this sales point.','Cet article n’est plus disponible dans ce point de vente.')} {row.name||row.id}</span>
              <Button type="button" variant="outline" size="sm" onClick={()=>setReturnedQuantity(row.id,'')}>{t('Remove','Retirer')}</Button>
            </div>)}
          </Step>
          {!!rows.length&&<Step sectionRef={packagingSection} n="3" title={t('Reusable packaging counted','Emballages réutilisables comptés')}>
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
          {!!rows.length&&<Step n="4" title={t('Replacements owed','Produits à remplacer')}>
            <label className="block text-sm">{t('What does this sales point still need?','Que reste-t-il à livrer à ce point de vente ?')}
              <select aria-label={t('Replacements owed','Produits à remplacer')} className={selectStyle} value={replacementMode}
                onChange={e=>setReplacementMode(e.target.value)}>
                <option value="all">{t('Replace all returned units','Remplacer toutes les unités retournées')}</option>
                <option value="none">{t('No replacements owed','Aucun remplacement dû')}</option>
                <option value="custom">{t('Set quantities by product','Choisir les quantités par produit')}</option>
              </select>
            </label>
            <p className="text-xs text-slate-600">{t('Enter zero for replacements already recorded or waived. Confirm each delivery when fresh goods are supplied.','Indiquez zéro pour les remplacements déjà enregistrés ou non dus. Confirmez chaque livraison au moment de remettre les produits frais.')}</p>
            {replacementMode==='custom'&&entered.map(row=><Count key={row.id}
              label={t('Still owed','Reste à livrer')+' · '+(row.product?.name||row.name)}
              min={0} max={Number(row.qty)} value={dueQty(row)} invalid={!whole(dueQty(row),0,Number(row.qty))}
              onChange={due=>editRow(row.id,current=>({...current,due}))}/>)}
          </Step>}
          {!!rows.length&&<label className="block text-sm">{t('Paper receipt reference (optional)','Référence du reçu papier (facultatif)')}
            <Input aria-label={t('Paper receipt reference','Référence du reçu papier')} className="mt-1 h-11" maxLength={120} value={reference} onChange={e=>setReference(e.target.value)}/></label>}
        </fieldset>}
        {review&&data&&<div className="space-y-3 rounded-xl border bg-slate-50 p-4">
          <div className="flex items-center gap-2"><PackageCheck className="shrink-0 text-primary" size={20} aria-hidden/><div><p className="text-xs text-slate-500">{data.date}</p><h3 className="font-semibold">{pointLabel(point)}</h3></div></div>
          {reference.trim()&&<p className="break-words text-sm">{reference.trim()}</p>}
          <ul className="divide-y border-y text-sm">{entered.map(row=><li className="py-2" key={row.id}>
            <p className="flex justify-between gap-3"><strong>{row.product?.name}</strong><span className="tabular-nums">{row.qty}</span></p>
            <p className="text-slate-600">{t('Still owed','Reste à livrer')} · {dueQty(row)}</p>
            {readyPacks(row.product).filter(p=>Number(row.counts[p.product_id])>0).map(p=><p key={p.product_id} className="text-slate-600">{p.product_name} · {row.counts[p.product_id]} {t('recovered','récupéré(s)')}</p>)}
          </li>)}</ul>
          <p className="text-sm"><strong>{returned}</strong> {t('expired units','unité(s) périmée(s)')} · <strong>{recovered}</strong> {t('reusable packages','emballage(s) réutilisable(s)')}{recovered>0&&destination?' → '+destination.name:''}</p>
          <p className="text-xs leading-relaxed text-slate-600">{t('Expired Loss is the original production cost less the value of the recovered packaging. Usable cups and bottles are debited to Inventory Assets → Recovered Packaging.','La perte sur périmés correspond au coût de production initial moins la valeur des emballages récupérés. Les pots et bouteilles réutilisables sont portés au débit du compte Actifs de stocks → Emballages récupérés.')}</p>
        </div>}
        {saveError&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{uiMessage(saveError)}{unresolved&&' '+t('Retry this receipt, or check receipt history before starting another return.','Réessayez cette réception ou vérifiez l’historique avant de saisir un autre retour.')}</p>}
      </>}
      <DialogFooter className="sticky -bottom-4 z-10 flex-row flex-wrap items-center justify-end gap-2 border-t bg-background py-3 sm:-bottom-6 sm:space-x-0">
        {receipt?<Button type="button" onClick={maybeClose}>{t('Done','Terminer')}</Button>:<>
          {review&&!unresolved?<Button type="button" variant="outline" disabled={busy} onClick={()=>setReview(false)}>{t('Edit counts','Modifier les quantités')}</Button>:<Button type="button" variant="outline" disabled={busy} onClick={maybeClose}>{t('Close','Fermer')}</Button>}
          {review?<Button type="button" disabled={busy||(!unresolved&&!ready)} onClick={post}>{busy?t('Recording…','Enregistrement…'):unresolved?t('Retry this receipt','Réessayer cette réception'):recovered>0?t('Confirm return and receive packaging','Confirmer le retour et les emballages'):t('Confirm return','Confirmer le retour')}</Button>:
            needsPackaging?
            <Button type="button" onClick={()=>{packagingSection.current?.focus({preventScroll:true});packagingSection.current?.scrollIntoView({block:'start'});}}>
              {t('Go to packaging','Aller aux emballages')}
            </Button>:
            <Button type="button" disabled={!ready||frozen||pointChange!==null} onClick={()=>{if(ready&&!frozen)setReview(true);}}>{t('Review return','Vérifier le retour')}</Button>}
        </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
