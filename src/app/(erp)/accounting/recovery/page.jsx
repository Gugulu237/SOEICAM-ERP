'use client';
import React,{useState} from 'react';
import {ui} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {Link} from '@/lib/router';
import PageHeader from '@/components/shared/PageHeader';
import ExpiryRecovery from '@/components/inventory/ExpiryRecovery';
import {Button} from '@/components/ui/button';
import {canRecordAccountantStock} from '@/lib/accountant-stock-access';
import AccountantStockDesk from '@/components/accounting/AccountantStockDesk';
export default function Page(){
  const fr=useLocaleRender()==='fr';
  const {principalRole,role,employee,allowedModules,loading}=useCurrentUser();
  const [warehouse,setWarehouse]=useState(false);
  if(loading)return <p role="status">{ui('Loading...')}</p>;
  if(canRecordAccountantStock(principalRole||role,employee,allowedModules))return <div className="min-w-0 space-y-5">
    <PageHeader title={fr?'Retours de périmés et dégustations':'Expired returns & dégustations'} actions={<Button variant="outline" asChild><Link to="/accounting">{ui('Accounting')}</Link></Button>}/>
    <AccountantStockDesk/>
    <details className="rounded-xl border bg-white p-4" onToggle={event=>setWarehouse(event.currentTarget.open)}>
      <summary className="min-h-10 cursor-pointer font-medium">{fr?'Périmés déjà en stock à l’entrepôt':'Expired stock already in the warehouse'}</summary>
      {warehouse&&<ExpiryRecovery/>}
    </details></div>;
  if(!['admin','cashier','warehouse_manager'].includes(role))return <p role="alert">{ui('Accounting handles expired-stock disposal and recovery.')}</p>;
  return <div className="min-w-0 space-y-5"><PageHeader title={ui('Expiry & recovery')} actions={<Button variant="outline" asChild><Link to="/accounting">{ui('Accounting')}</Link></Button>}/><ExpiryRecovery/></div>;
}
