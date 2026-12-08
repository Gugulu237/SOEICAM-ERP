'use client';

import React, {useEffect, useId, useState} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import {Input} from '@/components/ui/input';
import {accountingPeriodRange,adjacentAccountingRange} from '@/lib/accounting-period';
import {businessDate} from '@/lib/business-date';
import {getLocale, ui} from '@/lib/i18n';
import {useLocaleRender} from '@/lib/localization';

const modes = [['month','Month'], ['year','Year'], ['custom','Custom'], ['all','All dates']];

function matches(range, from, to) {
  return range && range.from === from && range.to === to;
}

function initialMode(from, to, allowOpen, options) {
  if (allowOpen && !from && !to) return 'all';
  if (!from || !to) return 'custom';
  if (matches(accountingPeriodRange({mode:'month', month:from.slice(0,7)},options),from,to)) return 'month';
  if (matches(accountingPeriodRange({mode:'year', year:from.slice(0,4)},options),from,to)) return 'year';
  return 'custom';
}

function shiftedPeriod(mode, value, step) {
  if (!accountingPeriodRange({mode,[mode]:value})) return '';
  if (mode === 'year') return String(Number(value) + step).padStart(4,'0');
  const total = Number(value.slice(0,4)) * 12 + Number(value.slice(5)) - 1 + step;
  return String(Math.floor(total / 12)).padStart(4,'0') + '-' + String(total % 12 + 1).padStart(2,'0');
}

function displayDate(value, formatter) {
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) ? formatter.format(date) : value;
}

export default function AccountingPeriodPicker({from='', to='', onChange, onValidityChange, allowOpen=false, maxDate, disabled=false, idPrefix, className='', children}) {
  useLocaleRender();
  const generatedId = useId(), id = idPrefix || generatedId;
  const [draft, setDraft] = useState(null);
  const current = draft && draft.baseFrom === from && draft.baseTo === to ? draft : null;
  const options = {allowOpenEnded:allowOpen, maxDate};
  const mode = current?.mode || initialMode(from,to,allowOpen,options);
  const today = businessDate();
  const anchor = to || from || today;
  const month = current?.month ?? anchor.slice(0,7);
  const year = current?.year ?? anchor.slice(0,4);
  const currentYear = Number(today.slice(0,4));
  const yearOptions = mode === 'year' ? [...new Set([year, ...Array.from({length:7}, (_,i) => String(currentYear + 1 - i))])]
    .filter(option => accountingPeriodRange({mode:'year',year:option},options)).sort().reverse() : [];
  const start = current?.from ?? from, end = current?.to ?? to;
  const formatter = new Intl.DateTimeFormat(getLocale(), {timeZone:'Africa/Douala',day:'numeric',month:'short',year:'numeric'});
  const invalid = Object.values(current?.badInputs || {}).some(Boolean) ||
    (mode !== 'all' && !accountingPeriodRange({mode,month,year,from:start,to:end}, options));
  useEffect(()=>{onValidityChange?.(!invalid);},[invalid,onValidityChange]);

  function change(nextMode, changes={}, badInputs={}) {
    const next = {mode:nextMode, month, year, from:start, to:end, ...changes, badInputs};
    const range = Object.values(badInputs).some(Boolean) ? null :
      nextMode === 'all' ? {from:'',to:''} : accountingPeriodRange(next,options);
    setDraft({...next, ...(range && {from:range.from,to:range.to}), baseFrom:range?.from ?? from, baseTo:range?.to ?? to});
    onValidityChange?.(!!range);
    if (range && !matches(range,from,to)) onChange(range);
  }
  function enter(field,event) {
    const {value,validity}=event.target;
    change(mode,{[field]:value},{...current?.badInputs,[field]:!!validity?.badInput});
  }
  function selectMode(nextMode) {
    if (nextMode === mode) return;
    const basis = to || from || today;
    if (nextMode === 'month') change(nextMode,{month:basis.slice(0,7)});
    else if (nextMode === 'year') change(nextMode,{year:basis.slice(0,4)});
    else change(nextMode,{from,to});
  }
  const value = mode === 'year' ? year : month;
  function arrow(step) {
    const next = mode === 'custom' ? adjacentAccountingRange(start,end,step) : {[mode]:shiftedPeriod(mode,value,step)};
    const valid = next && accountingPeriodRange({mode,...next},options);
    const label = mode === 'year' ? (step < 0 ? 'Previous year' : 'Next year') :
      mode === 'month' ? (step < 0 ? 'Previous month' : 'Next month') : (step < 0 ? 'Previous period' : 'Next period');
    const Icon = step < 0 ? ChevronLeft : ChevronRight;
    return <button type="button" title={ui(label)} aria-label={ui(label)} disabled={disabled || !valid}
      onClick={() => change(mode,next)} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border bg-background hover:bg-muted disabled:opacity-40">
      <Icon size={17} aria-hidden="true" />
    </button>;
  }

  return <fieldset disabled={disabled} className={'min-w-0 space-y-2 ' + className}>
    <legend className="mb-1 text-xs font-semibold text-muted-foreground">{ui('Reporting period')}</legend>
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      <div role="group" aria-label={ui('Reporting period')} className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border bg-muted p-1">
        {modes.filter(([key]) => key !== 'all' || allowOpen).map(([key,label]) => <button key={key} type="button" aria-pressed={mode === key} disabled={disabled}
          onClick={() => selectMode(key)} className={'min-h-11 rounded-lg px-2.5 text-sm font-medium focus-visible:outline-primary sm:px-3 ' + (mode === key ? 'bg-background text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
          {ui(label)}
        </button>)}
      </div>
      {(mode === 'month' || mode === 'year') && <div className={'flex min-w-0 max-w-full items-center gap-1 ' + (mode === 'month' ? 'w-full sm:w-80' : '')}>
        {arrow(-1)}
        <Input id={id + '-' + mode} aria-label={ui(mode === 'year' ? 'Year' : 'Month')} type={mode === 'year' ? 'number' : 'month'} list={mode === 'year' ? id + '-years' : undefined}
          min={mode === 'year' ? 1 : undefined} max={mode === 'year' ? (maxDate?.slice(0,4) || 9999) : maxDate?.slice(0,7)} value={value} disabled={disabled} aria-invalid={invalid || undefined}
          onChange={event => enter(mode,event)} className={mode === 'year' ? 'w-28' : 'min-w-0 flex-1 px-1 sm:px-3'}/>
        {mode === 'year' && <datalist id={id + '-years'}>{yearOptions.map(option => <option key={option} value={option}/>)}</datalist>}
        {arrow(1)}
      </div>}
      {mode === 'custom' && <div className="grid w-full min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2 sm:w-auto sm:grid-cols-2">
        <label htmlFor={id + '-from'} className="min-w-0 text-xs font-medium">{ui('From')}
          <Input id={id + '-from'} type="date" value={start} max={maxDate} disabled={disabled} aria-invalid={invalid || undefined}
            onChange={event => enter('from',event)} className="mt-1 sm:w-40"/>
        </label>
        <label htmlFor={id + '-to'} className="min-w-0 text-xs font-medium">{ui('To')}
          <Input id={id + '-to'} type="date" value={end} max={maxDate} disabled={disabled} aria-invalid={invalid || undefined}
            onChange={event => enter('to',event)} className="mt-1 sm:w-40"/>
        </label>
      </div>}
      {children}
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <div role="group" aria-label={ui('Quick periods')} className="flex min-w-0 flex-wrap items-center gap-1">
        {[['This month','month',today.slice(0,7)],['Last month','month',shiftedPeriod('month',today.slice(0,7),-1)],['This year','year',today.slice(0,4)]].map(([label,kind,target])=>
          <button key={label} type="button" disabled={disabled || !accountingPeriodRange({mode:kind,[kind]:target},options)} onClick={()=>change(kind,{[kind]:target})}
            className="min-h-11 rounded-lg px-2 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-primary">{ui(label)}</button>)}
      </div>
      {mode==='custom'&&start&&end&&<div role="group" aria-label={ui('Move the selected date range')} className="flex items-center gap-1">{arrow(-1)}{arrow(1)}</div>}
    </div>
    {invalid && <p role="alert" className="text-xs text-destructive">{ui('Choose a valid date range.')}</p>}
    <p role="status" className="text-xs tabular-nums text-muted-foreground">
      {from && <>{!to && ui('From') + ' '}<time dateTime={from}>{displayDate(from,formatter)}</time></>}
      {from && to && ' – '}
      {to && <>{!from && ui('To') + ' '}<time dateTime={to}>{displayDate(to,formatter)}</time></>}
      {!from && !to && allowOpen && ui('All dates')}
    </p>
  </fieldset>;
}
