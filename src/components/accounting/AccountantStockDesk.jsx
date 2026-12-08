'use client';
import React,{useState} from 'react';
import {ArrowRight,Gift,PackageCheck,CheckCircle2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {useLocaleRender} from '@/lib/localization';
import {ui} from '@/lib/i18n';
import {Link} from '@/lib/router';
import {formatAccountingXAF} from '@/lib/formatters';
import OutletExpiryReceiptForm from '@/components/inventory/OutletExpiryReceiptForm';
import CentralDegustationForm from '@/components/distribution/CentralDegustationForm';
import AccountantStockRegister from './AccountantStockRegister';

export default function AccountantStockDesk(){
  const fr=useLocaleRender()==='fr', t=(en,french)=>fr?french:en;
  const [form,setForm]=useState(null),[receipt,setReceipt]=useState(null),[version,setVersion]=useState(0);
  function saved(record){
    setReceipt({kind:form,record});if(form==='tasting')setForm(null);setVersion(n=>n+1);
  }
  const tasks=[
    {id:'return',Icon:PackageCheck,title:ui('Collect Returns'),
      detail:t('Select the sales point, count the expired products and record reusable cups or bottles.','Choisissez le point de vente, comptez les produits périmés et saisissez les pots ou bouteilles réutilisables.')},
    {id:'tasting',Icon:Gift,title:ui('Issue Degustation'),
      detail:t('Choose the finished products given away. Their production cost is charged to marketing.','Choisissez les produits finis offerts. Leur coût de production est imputé au marketing.')},
  ];
  const value=receipt?.record,loss=value?.expired_loss;
  return <section className="space-y-5">
    <div className="grid gap-3 md:grid-cols-2">{tasks.map(({id,Icon,title,detail})=><button key={id} type="button"
      onClick={()=>{setReceipt(null);setForm(id);}} className="flex min-h-28 w-full items-start gap-3 rounded-xl border bg-white p-4 text-left shadow-sm hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary">
      <span className="rounded-xl bg-secondary p-3 text-primary"><Icon aria-hidden size={22}/></span>
      <span className="flex-1"><strong className="block text-base">{title}</strong><span className="mt-1 block text-sm leading-5 text-muted-foreground">{detail}</span></span>
      <ArrowRight aria-hidden size={18} className="mt-1 shrink-0 text-primary"/>
    </button>)}</div>
    {receipt&&!form&&<div role="status" className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
      <CheckCircle2 aria-hidden size={18}/><strong>{receipt.kind==='return'?t('Expired return recorded','Retour de périmés enregistré'):t('Dégustation recorded','Dégustation enregistrée')}</strong>
      {value?.reference&&<span>{value.reference}</span>}
      {receipt.kind==='tasting'&&value?.cost!=null&&<span>{t('Marketing expense','Charge marketing')}: {formatAccountingXAF(value.cost)}</span>}
      {loss!=null&&<span>· {t('Expired Loss','Perte sur produits périmés')}: {formatAccountingXAF(loss)}</span>}
      {value?.journal_id&&<Button asChild size="sm" variant="link"><Link to={'/accounting/journals/'+encodeURIComponent(value.journal_id)}>{t('View journal','Voir l’écriture')}</Link></Button>}
    </div>}
    {form==='return'&&<OutletExpiryReceiptForm onClose={()=>setForm(null)} onSaved={saved}/>}
    {form==='tasting'&&<CentralDegustationForm accountingEntry onClose={()=>setForm(null)} onSaved={saved}/>}
    <details className="rounded-xl border bg-white px-4 py-3 text-sm">
      <summary className="cursor-pointer font-semibold">{t('Which accounts record a return or replacement?', 'Quels comptes enregistrent un retour ou un remplacement ?')}</summary>
      <dl className="mt-3 space-y-3">
        <div><dt className="font-medium">{t('Expired Loss', 'Perte sur produits périmés')}</dt>
          <dd>{t('Collect Returns charges the original cost of the expired goods less the value of the usable packaging collected.', 'À la collecte, ce compte enregistre le coût initial des produits périmés diminué de la valeur des emballages réutilisables récupérés.')}</dd></div>
        <div><dt className="font-medium">{t('Inventory Assets → Recovered Packaging', 'Actifs de stocks → Emballages récupérés')}</dt>
          <dd>{t('This balance sheet account holds the recorded value of recovered cups and bottles still in stock.', 'Ce compte du bilan présente la valeur comptabilisée des pots et bouteilles récupérés encore en stock.')}</dd></div>
        <div><dt className="font-medium">{t('Customer replacements', 'Remplacements clients')}</dt>
          <dd>{t('Delivering a free replacement charges the cost of the fresh stock issued. For an exchange recorded directly on a sale, the recognized packaging value reduces this expense.', 'La livraison d’un remplacement gratuit impute à ce compte le coût des produits frais sortis du stock. Pour un échange saisi directement lors d’une vente, la valeur comptabilisée des emballages récupérés diminue cette charge.')}</dd></div>
        <div><dt className="font-medium">{t('Inventory losses/gains', 'Pertes et gains sur stocks')}</dt>
          <dd>{t('Physical stock counts use this account for shortages and surpluses.', 'Lors d’un inventaire physique, ce compte enregistre les manquants et les excédents.')}</dd></div>
      </dl>
    </details>
    <AccountantStockRegister refreshKey={version}/>
  </section>;
}
