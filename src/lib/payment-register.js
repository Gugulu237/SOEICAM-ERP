import { erp } from '@/api/erpClient';
import { readAll } from '@/lib/field-pos';
import { tableReport } from '@/lib/report-models';
import {ui} from './i18n.js';

export function buildPaymentQuery(filters) {
  const query={};
  if(filters.type!=='all') query.payment_type=filters.type;
  if(filters.status!=='all') query.status=filters.status==='pending'?{$in:['pending_approval','approved']}:filters.status;
  if(filters.from||filters.to){
    query.payment_date={};
    if(filters.from)query.payment_date.$gte=filters.from;
    if(filters.to)query.payment_date.$lte=filters.to;
  }
  const term=filters.q.trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  if(term) query.$or=['payment_number','party_name','invoice_numbers','reference'].map(key=>({[key]:{$regex:term,$options:'i'}}));
  return query;
}
export async function paymentRegisterDocument(filters) {
  const rows=await readAll(erp.entities.Payment,buildPaymentQuery(filters),'-created_date');
  const report=tableReport('Receipts and payments',[
    {key:'payment_number',label:'Receipt / payment'}, {key:'payment_date',label:'Date',exportType:'date'}, {key:'payment_type',label:'Type'},
    {key:'party_name',label:'Party'},{key:'invoice_numbers',label:'Invoices',exportValue:r=>Array.isArray(r.invoice_numbers)?r.invoice_numbers.join(', '):r.invoice_numbers|| (r.receipt_allocations||[]).map(a=>a.invoice_number||a.invoice_id).join(', ')},
    {key:'amount',label:'Amount',exportType:'money',exportValue:r=>r.amount==null?null:Number(r.amount)},{key:'treasury_account_name',label:'Treasury account'},{key:'reference',label:'Reference'},
    {key:'receipt_recorded_by_name',label:'Recorded by',exportValue:r=>r.receipt_recorded_by_name||r.cashier_confirmed_name},{key:'receipt_recorded_at',label:'Recorded at',exportValue:r=>r.receipt_recorded_at||r.cashier_confirmed_at},
    {key:'approved_by',label:'Approved by'},{key:'status',label:'Status'},{key:'journal_id',label:'Journal ID'},
  ],rows,[['Payment type',filters.type],['Status',filters.status],['Search',filters.q||'All records'],['From',filters.from||'All dates'],['To',filters.to||'All dates']],['Only posted payments affect the ledger. Pending and rejected records remain labelled with their actual status.']);
  const groups=new Map();
  for(const row of rows){
    const type=row.payroll_advance_kind||row.payment_type||'',status=row.status||'';
    const key=JSON.stringify([type,status]),group=groups.get(key)||{type,status,count:0,cents:0};
    group.count++;group.cents+=Math.round(Number(row.amount||0)*100);groups.set(key,group);
  }
  report.period={from:filters.from,to:filters.to};
  report.workbookSections=[{title:ui('Summary'),filter:false,columns:[ui('Payment type'),ui('Status'),ui('Count'),{label:ui('Amount'),type:'money'}],
    rows:[...groups.values()].map(group=>[group.type,group.status,group.count,group.cents/100])},
    {...report.sections[0],filter:true,columns:[...report.sections[0].columns,ui('Advance type')],rows:report.sections[0].rows.map((cells,i)=>[...cells,rows[i].payroll_advance_kind||''])}];
  return report;
}
