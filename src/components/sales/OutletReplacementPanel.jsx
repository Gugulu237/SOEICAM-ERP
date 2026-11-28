'use client';

import React, {useEffect, useRef, useState} from 'react';
import {ChevronDown, PackageCheck, Truck} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {businessDate} from '@/lib/business-date';
import {notifyItemCatalogue} from '@/lib/item-catalogue-sync';
import {invokeFieldOps} from '@/lib/field-ops';
import {uiMessage} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';

const inputClass='h-11 w-full min-w-0 rounded-lg border bg-white px-3 text-sm';
const openLine=row=>row.remaining_quantity>0 && ['pending','partial'].includes(row.status);
const sumDue=rows=>rows.filter(openLine).reduce((total,row)=>total+row.remaining_quantity,0);
const pointName=row=>[...new Set([row.customer_name,row.location_name].filter(Boolean))].join(' · ');
const count=value=>/^\d+$/.test(value) && Number.isSafeInteger(Number(value));

async function request(body) {
  let data;
  try{({data}=await invokeFieldOps(body));}
  catch(e){throw Object.assign(Error(e?.response?.data?.error || e?.message || 'Could not load the replacement record.'),{status:e?.status || e?.response?.status});}
  if(!data || data.error)throw Error(data?.error || 'Could not load the replacement record.');
  return data;
}

function LegacyReview({row,t,onSaved}) {
  const [quantity,setQuantity]=useState(''),[note,setNote]=useState('');
  const [saving,setSaving]=useState(false),[error,setError]=useState('');
  const busy=useRef(false), key=useRef(null);
  const valid=count(quantity) && Number(quantity)<=row.collected_quantity && note.trim().length>0;
  async function save() {
    if(busy.current || !valid)return;
    busy.current=true;setSaving(true);setError('');
    try{
      key.current??=crypto.randomUUID();
      await request({action:'reviewOutletReplacement',pointKey:row.point_key,receiptLineId:row.id,
        owedQuantity:Number(quantity),note:note.trim(),requestKey:key.current});
      onSaved(t('Replacement balance confirmed.','Solde de remplacement confirmé.'));
    }catch(e){setError(e.message);}
    finally{busy.current=false;setSaving(false);}
  }
  return <fieldset disabled={saving} className="mt-2 space-y-2">
    <label className="block text-xs font-medium">{t('Units still owed','Unités restant à remplacer')}
      <input type="number" inputMode="numeric" min="0" max={row.collected_quantity} step="1" value={quantity}
        onChange={e=>setQuantity(e.target.value)} className={'mt-1 '+inputClass}/></label>
    <label className="block text-xs font-medium">{t('Receipt or reason for this balance','Justificatif ou motif de ce solde')}
      <input value={note} maxLength={200} onChange={e=>setNote(e.target.value)} className={'mt-1 '+inputClass}/></label>
    {error && <p role="alert" className="text-xs text-red-700">{uiMessage(error)}</p>}
    <Button type="button" size="sm" variant="outline" disabled={!valid || saving} onClick={save}>
      {t('Confirm balance','Confirmer le solde')}</Button>
  </fieldset>;
}

function PointDetails({rows,canDeliver,canReview,t,day,deliveryDate,onSaved}) {
  const [values,setValues]=useState({}),[reference,setReference]=useState(''),[error,setError]=useState('');
  const [pickedDate,setPickedDate]=useState(businessDate);
  const [saving,setSaving]=useState(false);
  const key=useRef(null), busy=useRef(false);
  const pending=rows.filter(openLine), review=rows.filter(r=>r.status==='review');
  const blocked=rows.filter(r=>r.status==='blocked');
  const date=deliveryDate??pickedDate,today=businessDate();
  const validDate=/^\d{4}-\d{2}-\d{2}$/.test(date) && date<=today;
  const available=row=>validDate && (row.eligible_from||row.date)<=date;
  const entered=pending.filter(r=>(values[r.id]||'')!=='');
  const invalid=entered.some(r=>!count(values[r.id]) || Number(values[r.id])>r.remaining_quantity || (Number(values[r.id])>0 && !available(r)));
  const selected=entered.filter(r=>Number(values[r.id])>0);
  const quantity=selected.reduce((total,r)=>total+Number(values[r.id]),0);
  async function deliver() {
    if(!canDeliver || busy.current || invalid || !quantity)return;
    busy.current=true; setSaving(true);setError('');
    try{
      key.current??=crypto.randomUUID();
      const data=await request({action:'recordOutletReplacementDelivery',pointKey:rows[0].point_key,date,
        requestKey:key.current,reference:reference.trim(),lines:selected.map(r=>({receipt_line_id:r.id,quantity:Number(values[r.id])}))});
      notifyItemCatalogue();
      onSaved(t('Delivery recorded','Livraison enregistrée')+' · '+pointName(rows[0])+' · '+(data.reference||data.id));
    }catch(e){setError(e.message);}
    finally{busy.current=false;setSaving(false);}
  }
  return <div className="space-y-3 border-t px-3 py-3 sm:px-4">
    {pending.length>0 && <fieldset disabled={saving} className="space-y-3">
      {canDeliver && <div className="flex flex-wrap items-center justify-between gap-2">
        {deliveryDate!==undefined ? <span className="text-xs text-slate-600">{t('Delivery date','Date de livraison')} · {validDate?day(date):t('Choose a valid supply date','Choisissez une date de livraison valide')}</span>
          :<label className="text-xs text-slate-600">{t('Delivery date','Date de livraison')}
            <input aria-label={t('Delivery date','Date de livraison')} type="date" max={today} value={pickedDate} onChange={e=>{setValues({});setPickedDate(e.target.value);}} className={'mt-1 '+inputClass}/></label>}
        <button type="button" disabled={!pending.some(available)} onClick={()=>setValues(Object.fromEntries(pending.filter(available).map(r=>[r.id,String(r.remaining_quantity)])))}
          className="min-h-10 text-sm font-semibold text-primary underline">{t('Fill all quantities','Remplir toutes les quantités')}</button></div>}
      <ul className="divide-y">{pending.map(row=><li key={row.id} className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-3 py-2">
        <div className="min-w-0"><p className="break-words text-sm font-semibold">{row.product_name}</p>
          <p className="break-words text-xs text-slate-600">{day(row.date)} · {row.reference} · {row.remaining_quantity} {t('owed','à remplacer')}</p>
          {canDeliver && validDate && !available(row) && <p className="text-xs text-amber-800">
            {t('Earliest delivery date','Première date de livraison possible')} · {day(row.eligible_from||row.date)}</p>}
          {row.issued_quantity>0 && <p className="text-xs text-slate-600">{row.issued_quantity} {t('already delivered','déjà livrées')}</p>}</div>
        {canDeliver && <label className="w-20 text-xs text-slate-600">{t('Delivered','Livrées')}
          <input aria-label={t('Delivered units','Unités livrées')+' · '+row.product_name+' · '+row.reference} type="number" inputMode="numeric" min="0" max={row.remaining_quantity} step="1" placeholder="0"
            disabled={!available(row)} value={values[row.id]??''} onChange={e=>setValues({...values,[row.id]:e.target.value})} className={'mt-1 '+inputClass}/></label>}
      </li>)}</ul>
      {canDeliver && <>
        {validDate && pending.some(row=>row.date>date) && <p className="text-xs text-slate-600">{t('Only returns collected by the delivery date can be replaced.','Seuls les retours collectés au plus tard à la date de livraison peuvent être remplacés.')}</p>}
        {quantity>0 && <label className="block max-w-md text-xs font-medium">{t('Delivery slip (optional)','Bon de livraison (facultatif)')}
          <input value={reference} maxLength={160} onChange={e=>setReference(e.target.value)} className={'mt-1 '+inputClass}/></label>}
        {invalid && <p role="alert" className="text-xs text-red-700">{t('Enter whole units up to the outstanding quantity.','Saisissez des unités entières dans la limite du solde restant.')}</p>}
        {error && <p role="alert" className="text-sm text-red-700">{uiMessage(error)}</p>}
        <Button type="button" disabled={invalid || !quantity || saving} onClick={deliver} className="min-h-11 whitespace-normal">
          <Truck size={16} className="mr-2" aria-hidden="true"/>{saving?t('Recording…','Enregistrement…'):t('Confirm delivery','Confirmer la livraison')}{quantity>0 && !invalid?' · '+quantity:''}</Button>
        <p className="text-xs text-slate-600">{t('Confirm after handover. These units are deducted from finished goods.','Confirmez après remise au client. Ces unités seront déduites du stock de produits finis.')}</p>
      </>}
    </fieldset>}
    {review.map(row=><details key={row.id} className="rounded-lg border bg-amber-50 p-3">
      <summary className="cursor-pointer break-words text-sm font-medium">{t('Balance to confirm','Solde à confirmer')} · {row.product_name} · {row.reference}</summary>
      <p className="mt-2 text-xs text-slate-700">{row.collected_quantity} {t('collected','collectées')} · {day(row.date)}</p>
      {canReview && <LegacyReview row={row} t={t} onSaved={onSaved}/>}
    </details>)}
    {blocked.map(row=><p key={row.id} className="rounded-lg bg-amber-50 p-3 text-sm">
      {row.product_name} · {row.reference} · {t('Accounting review required','Vérification comptable nécessaire')}</p>)}
    {rows.some(row=>row.deliveries?.length>0) && <details className="rounded-lg bg-slate-50 p-3">
      <summary className="cursor-pointer text-sm font-medium">{t('Recorded deliveries','Livraisons enregistrées')}</summary>
      <ul className="mt-2 divide-y">{rows.flatMap(row=>(row.deliveries||[]).map(delivery=>
        <li key={row.id+':'+delivery.id} className="break-words py-2 text-xs">
          <strong>{delivery.quantity} × {row.product_name}</strong> · {day(delivery.date)} · {delivery.reference||delivery.id}
        </li>))}</ul></details>}
  </div>;
}

export default function OutletReplacementPanel({customerId,locationId='',headOffice=false,refreshToken=0,onDelivered,deliveryDate,allowWrites=true}) {
  const language=useLocaleRender(), t=(en,fr)=>language==='fr'?fr:en;
  const day=value=>new Intl.DateTimeFormat(language,{day:'numeric',month:'short',year:'numeric',timeZone:'Africa/Douala'}).format(new Date(value+'T12:00:00Z'));
  const [result,setResult]=useState(null),[revision,setRevision]=useState(0),[expanded,setExpanded]=useState(false);
  const [point,setPoint]=useState(''),[history,setHistory]=useState(false),[notice,setNotice]=useState('');
  const scoped=Boolean(customerId), scope=JSON.stringify([customerId,locationId,headOffice,revision,refreshToken]);
  useEffect(()=>{
    let active=true;
    const selection=customerId ? {customerId,...(headOffice && !locationId?{headOffice:true}:{locationId})} : {};
    request({action:'outletReplacementWorkspace',...selection})
      .then(data=>{
        if(!Array.isArray(data.rows))throw Error('Could not load the replacement record.');
        if(active)setResult({scope,data});
      }).catch(e=>{if(active)setResult({scope,error:e.message,forbidden:e.status===403});});
    return ()=>{active=false;};
  },[scope,customerId,locationId,headOffice]);
  const current=result?.scope===scope?result:null, rows=current?.data?.rows||[];
  const byPoint=new Map();
  for(const row of rows){
    if(!byPoint.has(row.point_key))byPoint.set(row.point_key,[]);
    byPoint.get(row.point_key).push(row);
  }
  const groups=[...byPoint].sort((a,b)=>pointName(a[1][0]).localeCompare(pointName(b[1][0]),language));
  const actionable=group=>group[1].some(r=>openLine(r)||['review','blocked'].includes(r.status));
  const outstanding=groups.filter(actionable);
  const archived=groups.filter(group=>!actionable(group)&&group[1].some(r=>r.deliveries?.length));
  const shown=history?[...outstanding,...archived]:outstanding;
  const reviewCount=rows.filter(r=>['review','blocked'].includes(r.status)).length;
  function saved(message){setNotice(message);setRevision(n=>n+1);onDelivered?.();}
  if(current?.forbidden)return null;
  return <section aria-label={t('Outstanding replacements','Remplacements en attente')} className="min-w-0 overflow-hidden rounded-xl border border-teal-200 bg-white">
    <button type="button" aria-label={t('Outstanding replacements','Remplacements en attente')} aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)} className="flex w-full items-center gap-3 p-3 text-left sm:p-4">
      <Truck size={20} aria-hidden="true" className="shrink-0 text-teal-700"/>
      <span className="min-w-0 flex-1"><strong className="block text-sm">{t('Outstanding replacements','Remplacements en attente')}</strong>
        <span className="block text-xs text-slate-600">{!current?t('Checking balances…','Vérification des soldes…'):current.error?t('Balance unavailable','Solde indisponible'):
          [sumDue(rows)+' '+t('units owed','unités à remplacer'),...(!scoped && outstanding.length?[outstanding.length+' '+t('sales points','points de vente')]:[]),
            ...(reviewCount?[reviewCount+' '+t('to review','à vérifier')]:[])].join(' · ')}</span></span>
      <ChevronDown size={18} className={expanded?'rotate-180':''} aria-hidden="true"/>
    </button>
    {notice && <p role="status" className="flex items-center gap-2 px-4 pb-3 text-sm text-teal-800"><PackageCheck size={17}/>{notice}</p>}
    {current?.error && <div role="alert" className="px-4 pb-3 text-sm text-red-700">{uiMessage(current.error)}{' '}
      <button type="button" className="underline" onClick={()=>setRevision(n=>n+1)}>{t('Retry','Réessayer')}</button></div>}
    {expanded && current?.data && <div className="border-t">
      {!outstanding.length && <p className="px-4 py-3 text-sm">{t('No outstanding replacements.','Aucun remplacement en attente.')}</p>}
      {archived.length>0 && <button type="button" className="min-h-11 px-4 text-sm text-primary underline" onClick={()=>setHistory(v=>!v)}>
        {history?t('Hide settled points','Masquer les points soldés'):t('Show settled deliveries','Voir les livraisons soldées')}</button>}
      {shown.map(([key,items])=>{
        const open=scoped || point===key;
        return <div key={key} className="border-t">
          {!scoped && <button type="button" onClick={()=>setPoint(open?'':key)} aria-label={pointName(items[0])} aria-expanded={open} className="flex min-h-12 w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm">
            <strong>{pointName(items[0])}</strong><span className="shrink-0 tabular-nums">{sumDue(items)} <ChevronDown className="inline-block" size={14}/></span></button>}
          {scoped && shown.length>1 && <p className="px-4 pt-3 text-sm font-semibold">{pointName(items[0])}</p>}
          {open && <PointDetails key={scope+'|'+key+'|'+(deliveryDate??'')} rows={items} t={t} day={day} deliveryDate={deliveryDate} canDeliver={allowWrites && current.data.canDeliver===true} canReview={allowWrites && current.data.canReview===true} onSaved={saved}/>}
        </div>;
      })}
    </div>}
  </section>;
}
