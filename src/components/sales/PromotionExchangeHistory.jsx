'use client';

import React, {useEffect, useMemo, useState} from 'react';
import {ArrowLeft, ArrowRight, Gift, PackageOpen, RefreshCw, RotateCcw, Store} from 'lucide-react';
import {Button} from '@/components/ui/button';
import OutletExpiryReceiptForm from '@/components/inventory/OutletExpiryReceiptForm';
import CentralDegustationForm from '@/components/distribution/CentralDegustationForm';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {canRecordAccountantStock} from '@/lib/accountant-stock-access';
import {businessDate} from '@/lib/business-date';
import {errorMessage, invokeFieldOps} from '@/lib/field-ops';
import {ui, uiMessage} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';
import {promotionCustomerSummary} from '@/lib/promotion-customer-summary';
import {initialPromotionPeriod, promotionPeriodRange} from '@/lib/promotion-period';
import {useNavigate} from '@/lib/router';
import PromotionCustomerRow, {customerLabel, historyAmount, historyTypes} from './PromotionCustomerRow';
import OutletReplacementPanel from './OutletReplacementPanel';
import PromotionPeriodSelector from './PromotionPeriodSelector';

const emptyRecords = [];
const filterClass = 'mt-1 h-11 w-full min-w-0 rounded-lg border bg-white px-2.5 text-sm font-normal text-foreground';

function ActionCard({title, description, onClick, expiry = false}) {
  const Icon = expiry ? PackageOpen : Gift;
  const card = expiry ? 'border-amber-200 bg-amber-50 hover:border-amber-400 hover:bg-amber-100/70' : 'border-teal-200 bg-teal-50 hover:border-teal-500 hover:bg-teal-100/70';
  const tile = expiry ? 'bg-amber-700' : 'bg-teal-700';
  const text = expiry ? 'text-amber-950' : 'text-teal-950';
  const arrow = expiry ? 'border-amber-200 text-amber-800' : 'border-teal-200 text-teal-800';
  return <button type="button" aria-label={title} aria-haspopup="dialog" onClick={onClick}
    className={'group relative flex min-w-0 flex-col items-start gap-3 rounded-2xl border p-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 sm:min-h-28 sm:flex-row sm:items-center sm:gap-4 sm:p-5 ' + card}>
    <span aria-hidden="true" className={'grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-white sm:h-14 sm:w-14 ' + tile}><Icon size={27} strokeWidth={1.7}/></span>
    <span className={'min-w-0 flex-1 ' + text}><span className="block text-base font-bold leading-tight sm:text-lg">{title}</span>
      <span className="mt-1 block text-xs leading-relaxed sm:text-sm">{description}</span></span>
    <span aria-hidden="true" className={'absolute right-3 top-3 grid h-7 w-7 shrink-0 place-items-center rounded-full border bg-white/75 sm:static ' + arrow}>
      <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5"/>
    </span>
  </button>;
}

function HistoryFilter({label, aria, value, onChange, children}) {
  return <label className="block min-w-0 text-xs font-medium text-muted-foreground">{label}
    <select className={filterClass} aria-label={aria} value={value} onChange={e => onChange(e.target.value)}>{children}</select>
  </label>;
}

export default function PromotionExchangeHistory({readOnly = false, accountingEntryAllowed = false, onBack}) {
  const language = useLocaleRender(), t = (en, fr) => language === 'fr' ? fr : en;
  const dateFormatter = useMemo(() => new Intl.DateTimeFormat(language, {timeZone:'Africa/Douala', year:'numeric', month:'short', day:'numeric'}), [language]);
  const formatDay = day => {
    const date = new Date(day.length === 10 ? day + 'T12:00:00Z' : day);
    return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : day;
  };
  const today = businessDate(), navigate = useNavigate();
  const {user, employee, role, principalRole, allowedModules, loading: authLoading} = useCurrentUser();
  const nativeRole = principalRole || role;
  const stockWriter = canRecordAccountantStock(nativeRole, employee, allowedModules);
  const canSell = Boolean(user && !authLoading && !readOnly);
  const accountingEntry = stockWriter && nativeRole !== 'admin';
  const canCollect = Boolean(user && !authLoading && stockWriter && (!readOnly || (accountingEntryAllowed && accountingEntry)));
  const canGive = canSell || canCollect;

  const [period, setPeriod] = useState(() => initialPromotionPeriod(today));
  const [kind, setKind] = useState('all'), [employeeId, setEmployeeId] = useState(''), [customerId, setCustomerId] = useState('');
  const [opened, setOpened] = useState(null), [form, setForm] = useState(null);
  const [result, setResult] = useState(null), [reload, setReload] = useState(0);
  const range = promotionPeriodRange(period, today), from = range?.from, to = range?.to;
  const scope = JSON.stringify([user?.id, employee?.id, nativeRole, employee?.assigned_role, employee?.status, stockWriter, from, to, reload]);
  const data = !authLoading && result?.scope === scope ? result.data : null;
  const error = !authLoading && result?.scope === scope ? result.error : '';
  const refresh = () => setReload(value => value + 1);

  useEffect(() => {
    if (authLoading || !user?.id || !from || !to) return;
    let active = true;
    async function fetchReport() {
      try {
        const {data: report} = await invokeFieldOps({action: 'promotionExchangeReport', from, to});
        if (!report || report.error || !Array.isArray(report.records)) throw Error(report?.error || 'Could not load history.');
        if (active) setResult({scope, data: report});
      } catch (failure) {
        if (active) setResult({scope, error: errorMessage(failure)});
      }
    }
    fetchReport();
    return () => { active = false; };
  }, [authLoading, user?.id, scope, from, to]);

  const costs = data?.costs_visible === true;
  const allEmployees = data?.allEmployees === true;
  const records = data?.records || emptyRecords;
  const employeeChoices = useMemo(() => {
    const people = new Map();
    for (const row of records) {
      if (row.employee_id && !row.employee_attribution_missing) people.set(row.employee_id, row.employee_name || row.employee_id);
      if (row.recorded_by_employee_id) people.set(row.recorded_by_employee_id, row.recorded_by_employee_name || row.recorded_by_employee_id);
    }
    return [...people.entries()].sort((a, b) => a[1].localeCompare(b[1], language));
  }, [records, language]);
  const customers = useMemo(() => promotionCustomerSummary(records, {employeeId: allEmployees ? employeeId : ''}).groups
    .sort((a, b) => Number(a.key === 'unassigned') - Number(b.key === 'unassigned') || a.customer_name.localeCompare(b.customer_name, language)),
    [records, allEmployees, employeeId, language]);
  const {groups, totals} = useMemo(() => promotionCustomerSummary(records, {from, to, kind, employeeId: allEmployees ? employeeId : '', customerId, costsVisible: costs}),
    [records, from, to, kind, allEmployees, employeeId, customerId, costs]);
  function changePeriod(next) {
    setPeriod(next); setEmployeeId(''); setCustomerId(''); setOpened(null);
  }
  function openForm(type) {
    setForm({type, userId: user.id, role: nativeRole});
  }
  const activeForm = form && form.userId === user?.id && form.role === nativeRole ? form.type : null;

  return <section data-sleek-promotion-history className="mx-auto w-full max-w-6xl space-y-5 pb-6">
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Button type="button" variant="outline" size="icon" className="h-11 w-11 shrink-0 rounded-xl" aria-label={t('Back', 'Retour')}
        onClick={() => onBack ? onBack() : navigate('/sales?tab=all')}><ArrowLeft size={18}/></Button>
      <h1 className="min-w-0 flex-1 text-xl font-bold leading-tight tracking-tight sm:text-2xl">{t('Dégustations & exchanges', 'Dégustations et échanges')}</h1>
    </header>

    {canGive && <div className={'grid gap-3 ' + (canCollect ? 'grid-cols-2' : '')}>
      {canCollect && <ActionCard expiry title={ui('Collect Returns')}
        description={t('Receive expired products and recover their packaging.', 'Réceptionnez les produits périmés et récupérez leurs emballages.')}
        onClick={() => openForm('return')}/>}
      <ActionCard title={ui('Issue Degustation')}
        description={t('Record samples given out from finished goods.', 'Enregistrez les produits finis offerts en dégustation.')}
        onClick={() => openForm('degustation')}/>
    </div>}

    {user && !authLoading && <OutletReplacementPanel key={JSON.stringify([user.id,employee?.id,nativeRole,canGive])}
      allowWrites={canGive} refreshToken={reload} onDelivered={refresh}/>}
    <section className="overflow-hidden rounded-2xl border bg-white">
      <div className="space-y-4 border-b p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold tracking-tight">{t('History by customer', 'Historique par client')}</h2>
          <div className="flex shrink-0 items-center gap-1">
            {canSell && <Button type="button" variant="outline" size="sm" className="min-h-10 gap-1.5" aria-label={t('Record exchange', 'Enregistrer un échange')}
              onClick={() => navigate('/sales/new?purpose=exchange')}><RotateCcw size={15} aria-hidden="true"/>{t('Record exchange', 'Enregistrer un échange')}</Button>}
            <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" disabled={!range || (!data && !error)}
              aria-label={t('Refresh', 'Actualiser')} onClick={refresh}><RefreshCw size={16} aria-hidden="true"/></Button>
          </div>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <PromotionPeriodSelector value={period} onChange={changePeriod}/>
          {range && <p className="py-1 text-xs text-muted-foreground"><time dateTime={from}>{formatDay(from)}</time>
            {to !== from && <>{' – '}<time dateTime={to}>{formatDay(to)}</time></>}</p>}
        </div>
        <div className={'grid grid-cols-2 gap-3 ' + (allEmployees ? 'sm:grid-cols-3' : '')}>
          <HistoryFilter label={t('Activity', 'Activité')} aria={t('History type', 'Type d’historique')} value={kind} onChange={value => {setKind(value); setOpened(null);}}>
            <option value="all">{t('All activities', 'Toutes les activités')}</option>
            {Object.entries(historyTypes).map(([key, labels]) => <option key={key} value={key}>{t(...labels)}</option>)}
          </HistoryFilter>
          <HistoryFilter label={t('Customer', 'Client')} aria={t('History customer', 'Client de l’historique')} value={customerId} onChange={value => {setCustomerId(value); setOpened(null);}}>
            <option value="">{t('All customers', 'Tous les clients')}</option>
            {customers.map(group => <option key={group.key} value={group.key}>{customerLabel(group, t)}</option>)}
          </HistoryFilter>
          {allEmployees && <HistoryFilter label={t('Recorded by', 'Enregistré par')} aria={t('History employee', 'Employé de l’historique')}
            value={employeeId} onChange={value => {setEmployeeId(value); setCustomerId(''); setOpened(null);}}>
            <option value="">{t('All employees', 'Tous les employés')}</option>
            {employeeChoices.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </HistoryFilter>}
        </div>
      </div>

      {!range ? <p role="status" className="p-5 text-sm text-muted-foreground">{t('Select a valid reporting period.', 'Choisissez une période valide.')}</p>
        : error ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2 bg-red-50 p-4 text-sm text-red-800">
          <span>{uiMessage(error)}</span><Button type="button" variant="outline" size="sm" onClick={refresh}>{t('Retry', 'Réessayer')}</Button></div>
        : !data ? <p role="status" className="p-5 text-sm text-muted-foreground">{t('Loading history…', 'Chargement de l’historique…')}</p>
        : groups.length ? <>
          <div className="flex items-center justify-between gap-3 border-b bg-slate-50 px-3 py-2.5 text-xs font-medium text-muted-foreground sm:px-5">
            <span>{t('Customer', 'Client')}</span><span className="pr-7">{costs ? t('Total value', 'Valeur totale') : t('Total quantity', 'Quantité totale')}</span></div>
          <ul className="divide-y">{groups.map(group => {
            const open = opened?.scope === scope && opened.key === group.key;
            return <PromotionCustomerRow key={group.key} group={group} costs={costs} t={t} formatDay={formatDay} open={open}
              onToggle={() => setOpened(open ? null : {scope, key: group.key})}/>;
          })}</ul>
          <div className="flex items-center justify-between gap-3 border-t bg-slate-50 px-3 py-3.5 text-sm sm:px-5">
            <span className="font-semibold">{t('Period total', 'Total de la période')}</span>
            <strong className="pr-7 text-right tabular-nums">{historyAmount(totals.all, costs, t)}</strong></div>
        </> : <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
          <Store size={24} aria-hidden="true"/><p>{t('No records for these filters.', 'Aucun enregistrement pour ces filtres.')}</p></div>}
    </section>
    {activeForm === 'return' && canCollect && <OutletExpiryReceiptForm onClose={() => setForm(null)} onSaved={refresh}/>}
    {activeForm === 'degustation' && canGive && <CentralDegustationForm {...(accountingEntry ? {accountingEntry: true} : {})}
      onClose={() => setForm(null)} onSaved={() => {setForm(null); refresh();}}/>}
  </section>;
}
