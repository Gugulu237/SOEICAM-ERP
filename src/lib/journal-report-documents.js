import {ui} from './i18n.js';
import {journalSourceReference} from './journal-corrections.js';
import {journalCents,ledgerStatuses} from '../server/domain/journal-validation.js';

const dateColumn=label=>({label:ui(label),type:'date'});
const moneyColumn=label=>({label:ui(label),type:'money'});
const label=value=>ui(String(value||'').replaceAll('_',' '));
const amount=value=>journalCents(value??0)/100;
const difference=(a,b)=>Math.round((a-b)*100)/100;

function add(total,cents) {
  const result=total+cents;
  if(!Number.isSafeInteger(result))throw Error(ui('The report total exceeds the supported precision.'));
  return result;
}

export function ledgerDocument(account,from,to,opening,transactions,closing) {
  const columns=[dateColumn('Date'),ui('Journal'),ui('Description'),ui('Source'),moneyColumn('Debit'),moneyColumn('Credit'),moneyColumn('Running balance')];
  const periodDebit=transactions.reduce((total,row)=>add(total,row.debitCents),0)/100;
  const periodCredit=transactions.reduce((total,row)=>add(total,row.creditCents),0)/100;
  const rowValues=transactions.map(row=>[row.journal.entry_date,row.journal.journal_number,row.description||row.journal.description,
    label(row.journal.source_module||'manual'),row.debit,row.credit,row.running]);
  const metadata=[[ui('Account'),account?[account.account_number,account.name].filter(Boolean).join(' - '):''],
    [ui('Normal balance'),label(account?.normal_balance)],[ui('From'),from],[ui('To'),to],[ui('Basis'),ui('Posted journals')]];
  const openingRow=[from,'',ui('Opening balance'),'','','',opening];
  const closingRow=[to,'',ui('Closing balance'),'','','',closing];
  return {title:ui('General ledger'),period:{from,to},metadata,sections:[{title:ui('Account ledger'),columns,
    rows:[openingRow,...rowValues],totals:[closingRow]}],workbookSections:[
    {title:ui('Account summary'),filter:false,columns:[ui('Account'),moneyColumn('Opening balance'),moneyColumn('Period debit'),moneyColumn('Period credit'),moneyColumn('Closing balance')],
      rows:[[account?.name||'',opening,periodDebit,periodCredit,closing]]},
    {title:ui('Account ledger'),columns,rows:rowValues,totals:[[to,'',ui('Period totals'),'',periodDebit,periodCredit,''],closingRow]},
  ]};
}

export function trialDocument(from,to,rows,totals,fields) {
  const balanced=totals.closingDebit===totals.closingCredit;
  const columns=[ui('Account code'),ui('Account name'),...['Opening debit','Opening credit','Period debit','Period credit','Closing debit','Closing credit'].map(moneyColumn)];
  const detail={title:ui('Trial balance'),columns,rows:rows.map(row=>[row.account_number,row.name,...fields.map(field=>row[field])]),
    totals:[['',ui('Totals'),...fields.map(field=>totals[field])]]};
  return {title:ui('Trial balance'),period:{from,to},metadata:[[ui('From'),from],[ui('To'),to],[ui('Basis'),ui('Posted journals')]],
    notes:[balanced?ui('Total debits equal total credits.'):ui('Trial balance difference')+' '+difference(totals.closingDebit,totals.closingCredit)+' XAF'],
    sections:[detail],workbookSections:[{title:ui('Balance checks'),filter:false,
      columns:[ui('Measure'),moneyColumn('Debit'),moneyColumn('Credit'),moneyColumn('Difference')],
      rows:[['Opening balance',totals.openingDebit,totals.openingCredit],['Period movements',totals.periodDebit,totals.periodCredit],
        ['Closing balance',totals.closingDebit,totals.closingCredit]].map(([name,debit,credit])=>[ui(name),debit,credit,difference(debit,credit)])},detail]};
}

function headerSection(journals) {
  return {title:ui('Journal register'),columns:[ui('Journal'),dateColumn('Entry date'),ui('Description'),ui('Source'),ui('Source document'),ui('Source document ID'),
    moneyColumn('Debit'),moneyColumn('Credit'),ui('Status'),ui('Recorded at'),ui('Posted at'),ui('Posted by'),ui('Source document reference')],
    rows:journals.map(j=>[j.journal_number,j.entry_date,j.description,label(j.source_module||'manual'),j.source_document_type,j.source_document_id,
      amount(j.total_debit),amount(j.total_credit),label(j.status),j.created_date,j.posted_at,j.posted_by,journalSourceReference(j)])};
}

export function journalRegisterDocument(filters,journals,lines) {
  const {q,status,source,from,to}=filters;
  const headers=headerSection(journals);
  const metadata=[[ui('From'),from||ui('All dates')],[ui('To'),to||ui('All dates')],[ui('Status'),status&&status!=='all'?label(status):ui('All statuses')],
    [ui('Source'),source&&source!=='all'?label(source):ui('All sources')],[ui('Search'),q||'']];
  const report={title:ui('Journal register'),period:{from,to},metadata,sections:[headers],
    notes:[ui('Drafts do not affect the ledger. Reversed journals retain their history.')]};
  if(lines===undefined)return report;

  const grouped=new Map(journals.map(j=>[j.id,[]]));
  for(const line of lines){
    const group=grouped.get(line.journal_id);
    if(!group)throw Error(ui('The journal lines do not match the selected register.'));
    group.push(line);
  }
  const detailRows=[],counts=new Map();
  for(const journal of journals){
    const group=grouped.get(journal.id);
    let debit=0,credit=0;
    for(const line of group){
      const d=journalCents(line.debit??0),c=journalCents(line.credit??0);
      debit=add(debit,d);credit=add(credit,c);
      detailRows.push([journal.entry_date,journal.journal_number,label(journal.status),line.account_number||'',line.account_name||line.account_id,
        line.description||journal.description,label(journal.source_module||'manual'),d/100,c/100]);
    }
    if(ledgerStatuses.includes(journal.status)&&(group.length<2||debit!==credit||debit!==journalCents(journal.total_debit)||credit!==journalCents(journal.total_credit))){
      throw Error(ui('A posted journal is incomplete or does not balance. Run the accounting integrity check.'));
    }
    const status=journal.status;
    const sum=counts.get(status)||{count:0,debit:0,credit:0};
    sum.count++;sum.debit=add(sum.debit,journalCents(journal.total_debit));sum.credit=add(sum.credit,journalCents(journal.total_credit));
    counts.set(status,sum);
  }
  const ledger=Array.from(counts).filter(([status])=>ledgerStatuses.includes(status)).map(([,sum])=>sum);
  const bookedDebit=ledger.reduce((sum,item)=>add(sum,item.debit),0)/100;
  const bookedCredit=ledger.reduce((sum,item)=>add(sum,item.credit),0)/100;
  report.workbookSections=[
    {title:ui('Journal summary'),filter:false,columns:[ui('Status'),ui('Journals'),moneyColumn('Debit'),moneyColumn('Credit')],
      rows:[...counts].map(([status,sum])=>[label(status),sum.count,sum.debit/100,sum.credit/100]),
      totals:[[ui('Posted ledger totals'),ledger.reduce((sum,item)=>sum+item.count,0),bookedDebit,bookedCredit]]},
    headers,{title:ui('Journal lines'),columns:[dateColumn('Date'),ui('Journal'),ui('Status'),ui('Account code'),ui('Account name'),
      ui('Description'),ui('Source'),moneyColumn('Debit'),moneyColumn('Credit')],rows:detailRows},
  ];
  return report;
}

export function journalDetailDocument(journal,lines) {
  const date=journal.entry_date;
  const report=journalRegisterDocument({from:date,to:date},[journal],lines);
  const detail=report.workbookSections.at(-1);
  const voucher={...detail,totals:[['','','','','',ui('Totals'),'',amount(journal.total_debit),amount(journal.total_credit)]]};
  return {title:[ui('Journal entry'),journal.journal_number].filter(Boolean).join(' - '),period:{from:date,to:date},
    metadata:[[ui('Journal'),journal.journal_number],[ui('Date'),date],[ui('Status'),label(journal.status)],
      [ui('Description'),journal.description],[ui('Source document'),journal.source_document_type||''],
      [ui('Source document reference'),journalSourceReference(journal)],[ui('Source document ID'),journal.source_document_id||''],
      [ui('Posted by'),journal.posted_by_name||journal.posted_by||''],[ui('Posted At'),journal.posted_at||'']],
    sections:[voucher]};
}
