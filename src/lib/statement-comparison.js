import {accountingPeriodRange} from './accounting-period.js';

function dateAt(value){return new Date(value+'T12:00:00Z');}
const iso=date=>date.toISOString().slice(0,10);
function shiftDays(value,days){
  const date=dateAt(value);
  date.setUTCDate(date.getUTCDate()+days);
  return iso(date);
}
function shiftMonths(value,months){
  const date=dateAt(value),day=date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth()+months);
  const last=new Date(date);
  last.setUTCMonth(last.getUTCMonth()+1,0);
  date.setUTCDate(Math.min(day,last.getUTCDate()));
  return iso(date);
}

export function statementComparisonPeriod({from,to},choice){
  if(!choice||choice==='none'||!from||!to||!accountingPeriodRange({mode:'custom',from,to}))return null;
  const fullEnd=accountingPeriodRange({mode:'month',month:to.slice(0,7)}).to;
  if(choice==='year'){
    const priorEnd=shiftMonths(to,-12);
    return {from:shiftMonths(from,-12),to:from.endsWith('-01')&&to===fullEnd?
      accountingPeriodRange({mode:'month',month:priorEnd.slice(0,7)}).to:priorEnd};
  }
  if(choice!=='previous')return null;
  if(from.endsWith('-01')&&to===fullEnd){
    const start=dateAt(from),end=dateAt(to),months=(end.getUTCFullYear()-start.getUTCFullYear())*12+end.getUTCMonth()-start.getUTCMonth()+1;
    return {from:shiftMonths(from,-months),to:shiftDays(from,-1)};
  }
  const days=Math.round((dateAt(to)-dateAt(from))/86400000)+1;
  return {from:shiftDays(from,-days),to:shiftDays(from,-1)};
}
