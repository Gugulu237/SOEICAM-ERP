'use client';
import React,{useEffect,useState} from 'react';
import {useAuth} from '@/lib/AuthContext';
import {invokeFieldOps} from '@/lib/field-ops';
import {formatAccountingXAF,formatDate,formatQuantity} from '@/lib/formatters';
import {useLocaleRender} from '@/lib/localization';
import {Link} from '@/lib/router';
import AccountingPeriodPicker from './AccountingPeriodPicker';

function RegisterRow({row,t}){
  const isReturn=row.kind==='return';
  const type=isReturn?t('Expired return','Retour de périmés'):t('Dégustation','Dégustation');
  if(row.needs_review)return <li className="space-y-1 bg-amber-50 p-3 text-sm text-amber-950">
    <strong>{type} · {t('Needs review','À vérifier')}</strong>
    <p>{t('Check the stock movements and journal for this receipt.','Vérifiez les mouvements de stock et l’écriture de ce bordereau.')}</p>
    <span className="break-all text-xs">{row.id}</span>
  </li>;
  const quantity=line=>formatQuantity(line.quantity)+(line.unit?' '+line.unit:'');
  return <li><details className="group">
    <summary className="cursor-pointer rounded-lg p-3 text-sm focus-visible:outline-primary">
      <span className="ml-1 font-semibold">{type}</span>
      {row.point&&<span className="ml-2 break-words">{row.point}</span>}
      <span className="mt-1 flex flex-wrap justify-between gap-x-3 gap-y-1 pl-4 text-xs text-muted-foreground">
        <span><time dateTime={row.date}>{formatDate(row.date+'T12:00:00')}</time> · {row.reference} · {t('Units','Unités')}: {formatQuantity(row.quantity)}</span>
        <strong className="text-foreground">{isReturn?t('Expired Loss','Perte sur produits périmés'):t('Marketing expense','Charge de marketing')}: {formatAccountingXAF(row.expense)}</strong>
      </span>
    </summary>
    <div className="mx-3 mb-3 space-y-2 border-l-2 pl-4 text-sm">
      <p>{t('Recorded by','Saisi par')} : {row.recorded_by_name}</p>
      {isReturn&&<dl className="space-y-1">
        <div className="flex flex-wrap gap-x-2"><dt>{t('Original cost of goods sold','Coût d’origine des produits vendus')} :</dt><dd>{formatAccountingXAF(row.original_cost)}</dd></div>
        <div className="flex flex-wrap gap-x-2"><dt>{t('Recovered packaging','Emballages récupérés')} :</dt><dd>{formatAccountingXAF(row.recovered_value)}{row.warehouse?' · '+row.warehouse:''}</dd></div>
      </dl>}
      <ul className="space-y-1">{row.lines.map((line,index)=><li key={index}>
        <span>{line.name} · {quantity(line)}</span>
        {line.recovered?.length>0&&<span className="block pl-3 text-xs text-muted-foreground">{t('Recovered','Récupéré')} : {line.recovered.map(pkg=>pkg.name+' × '+quantity(pkg)).join(', ')}</span>}
      </li>)}</ul>
      {row.journal_id?<Link to={'/accounting/journals/'+encodeURIComponent(row.journal_id)} className="inline-block rounded py-1 font-semibold text-primary underline">
        {t('View journal entry','Voir l’écriture')} · {row.journal_number||row.reference}
      </Link>:<p className="text-xs text-muted-foreground">{row.previously_expensed?t('Already expensed when issued.','Charge déjà constatée à la sortie de stock.'):t('No journal entry: zero recorded stock value.','Aucune écriture : la valeur enregistrée du stock est nulle.')}</p>}
    </div>
  </details></li>;
}

export default function AccountantStockRegister({refreshKey=0}){
  const fr=useLocaleRender()==='fr',t=(en,french)=>fr?french:en;
  const {user}=useAuth(),userId=user?.id;
  const [retry,setRetry]=useState(0),[result,setResult]=useState(null);
  const [view,setView]=useState({from:'',to:'',page:0});
  useEffect(()=>{
    if(!userId)return;
    let current=true;
    (async()=>{
      try{
        const {from,to,page}=view;
        const {data}=await invokeFieldOps({action:'accountantStockRegister',...(from&&{from}),...(to&&{to}),...(page&&{page})});
        if(!Array.isArray(data?.records))throw Error('Unavailable');
        if(current)setResult({userId,refreshKey,retry,view,records:data.records,hasMore:data.hasMore===true});
      }catch{
        if(current)setResult({userId,refreshKey,retry,view,error:true});
      }
    })();
    return ()=>{current=false;};
  },[userId,refreshKey,retry,view]);
  const state=userId&&result?.userId===userId&&result.refreshKey===refreshKey&&result.retry===retry&&result.view===view?result:null;
  return <section className="rounded-xl border bg-white" aria-label={t('Returns and dégustations register','Registre des retours et dégustations')}>
    <header className="space-y-3 border-b px-4 py-3">
      <h3 className="font-semibold">{t('Returns and dégustations register','Registre des retours et dégustations')}</h3>
      <AccountingPeriodPicker from={view.from} to={view.to} allowOpen onChange={range=>setView({...range,page:0})}/>
    </header>
    {!state?<p className="p-4 text-sm" role="status">{t('Loading entries…','Chargement des écritures…')}</p>
      :state.error?<div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm"><span>{t('Could not load recent entries.','Impossible de charger les dernières écritures.')}</span><button type="button" className="rounded font-semibold text-primary underline" onClick={()=>setRetry(n=>n+1)}>{t('Retry','Réessayer')}</button></div>
      :state.records.length?<ul className="divide-y">{state.records.map(row=><RegisterRow key={row.id} row={row} t={t}/>)}</ul>
      :<p className="p-4 text-sm text-muted-foreground">{t('No returns or dégustations in this period.','Aucun retour ni aucune dégustation sur cette période.')}</p>}
    {state&&!state.error&&(view.page>0||state.hasMore)&&<nav aria-label={t('Register pages','Pages du registre')} className="flex items-center justify-between gap-2 border-t px-4 py-2 text-sm">
      <button type="button" className="min-h-11 text-primary disabled:opacity-40" disabled={view.page===0} onClick={()=>setView({...view,page:view.page-1})}>{t('Previous','Précédente')}</button>
      <span>Page {view.page+1}</span>
      <button type="button" className="min-h-11 text-primary disabled:opacity-40" disabled={!state.hasMore} onClick={()=>setView({...view,page:view.page+1})}>{t('Next','Suivante')}</button>
    </nav>}
  </section>;
}
