import {statementLines,PL_TYPES} from './statements.js';
import {financialPosition} from './financial-position.js';
import {cashFlowAllocationText,cashFlowOperations,cashSpending} from './cash-flow.js';
import {ui} from './i18n.js';

const money=label=>({label:ui(label),type:'money'});
const dateColumn=label=>({label:ui(label),type:'date'});
const rounded=value=>Math.round(value*100)/100;
const rangeText=range=>range.from+' – '+range.to;
const textColumns=(...labels)=>labels.map(label=>ui(label));

function compareColumns(period,prior,asAt=false){
  const edges=range=>asAt?range.to:rangeText(range);
  return [{label:edges(period),type:'money'},...(prior?[{label:edges(prior),type:'money'},money('Change')]:[])];
}
function compareValues(amount,other,compare){
  return compare?[amount,other,rounded(amount-other)]:[amount];
}
function withWorkbook(document,period,prior,sections){
  const statusValues=new Set(['Posted journals','Recorded sales and expenses','Not checked','Review unavailable','Not available','Current posted balances']);
  const metadata=(document.metadata||[]).map(([label,value])=>[ui(label),statusValues.has(value)?ui(value):value]);
  return {...document,title:ui(document.title),currency:'XAF',period,metadata:[...metadata,...(prior?[[ui('Comparison period'),rangeText(prior)],[ui('Detail period'),rangeText(period)]]:[])],
    workbookSections:sections};
}

function verifiedLines(snapshot,period){
  if(!snapshot?.journalsById||!Array.isArray(snapshot.lines))return null;
  return statementLines({...snapshot,fromDate:period.from,toDate:period.to});
}
function journalActivity(snapshot,period,types,ledger=verifiedLines(snapshot,period)){
  if(!ledger)return null;
  const accountMap=new Map(snapshot.accounts.map(account=>[account.id,account]));
  const rows=ledger
    .filter(line=>line.journal.entry_date>=period.from&&(!types||types.includes(accountMap.get(line.account_id)?.account_type)))
    .map(line=>{
      const account=accountMap.get(line.account_id),journal=line.journal;
      return [journal.entry_date,journal.journal_number||journal.id,account.account_number||'',account.name||'',
        line.description||journal.description||'',journal.reference||journal.source_document_id||'',journal.source_module||'',line.debit,line.credit];
    })
    .sort((a,b)=>a[0].localeCompare(b[0])||String(a[1]).localeCompare(String(b[1]),undefined,{numeric:true})||String(a[2]).localeCompare(String(b[2]),undefined,{numeric:true}));
  return {title:ui('Journal detail'),filter:true,columns:[dateColumn('Date'),...textColumns('Journal','Account number','Account name','Description','Reference','Source'),money('Debit'),money('Credit')],rows};
}

function accountComparison(groups,priorGroups,prior){
  const rows=[];
  for(const [heading,current] of groups){
    const previous=priorGroups?.find(([label])=>label===heading)?.[1]||[];
    const byId=new Map([...previous,...current].map(account=>[account.id,account]));
    const currentById=new Map(current.map(a=>[a.id,a.amount])),priorById=new Map(previous.map(a=>[a.id,a.amount]));
    for(const a of [...byId.values()].sort((a,b)=>Number(!!a.presentationOnly)-Number(!!b.presentationOnly)||String(a.account_number).localeCompare(String(b.account_number),undefined,{numeric:true}))){
      const now=currentById.get(a.id)??0,before=priorById.get(a.id)??0;
      if(now||before)rows.push([ui(heading),a.account_number||'',a.name,...compareValues(now,before,!!prior)]);
    }
  }
  return rows;
}

const presentationRow=Symbol('sales presentation');
export function salesReconciliationRows(summary){
  const accounts=summary.revenue||[],adjustment=summary.basis==='vat_included'?summary.salesVat||0:0;
  const ledgerCents=accounts.reduce((n,a)=>n+Math.round(a.amount*100),0);
  if(ledgerCents+Math.round(adjustment*100)!==Math.round(summary.totalRevenue*100)){
    throw Error(ui('Sales account detail does not reconcile to the statement. Refresh the report.'));
  }
  return adjustment?[...accounts,{id:presentationRow,name:ui('Sales presentation adjustment (non-posting)'),account_number:'',amount:adjustment,presentationOnly:true}]:accounts;
}
function incomeGroups(s){
  return [['Revenue',salesReconciliationRows(s)],['Cost of goods sold',s.cogs],['Operating expenses',s.expenses],['Other income',s.otherIncome],['Other expenses',s.otherExpenses]];
}
function salesEvidenceSection(summary,ledger,period){
  const evidence=summary.salesPresentationEvidence;
  if(!summary.salesVat||!evidence||!ledger)return null;
  const accounts=new Set(evidence.accountIds),journals=new Set(evidence.journalIds),byJournal=new Map();
  for(const line of ledger){
    if(line.journal.entry_date<period.from||!accounts.has(line.account_id)||!journals.has(line.journal_id))continue;
    const row=byJournal.get(line.journal_id)||{journal:line.journal,cents:0};
    row.cents+=line.creditCents-line.debitCents;
    byJournal.set(line.journal_id,row);
  }
  const rows=[...byJournal.values()].sort((a,b)=>a.journal.entry_date.localeCompare(b.journal.entry_date)||String(a.journal.journal_number).localeCompare(String(b.journal.journal_number),undefined,{numeric:true}));
  if(rows.reduce((n,row)=>n+row.cents,0)!==Math.round(summary.salesVat*100))throw Error(ui('Sales account detail does not reconcile to the statement. Refresh the report.'));
  return {title:ui('Sales presentation evidence'),filter:true,columns:[dateColumn('Date'),...textColumns('Journal','Reference','Description'),money('Sales presentation adjustment (non-posting)')],
    rows:rows.map(({journal:j,cents})=>[j.entry_date,j.journal_number||j.id,j.reference||j.source_document_id||'',j.description||'',cents/100])};
}
export function incomeWorkbook(document,period,summary,snapshot,prior=null,previous=null,recurring=null){
  const sum=rows=>rounded(rows.reduce((n,r)=>n+r.amount,0));
  const measures=s=>[s.totalRevenue,s.totalCogs,s.grossProfit,s.totalExpenses,s.operatingProfit,sum(s.otherIncome),sum(s.otherExpenses),s.net];
  const labels=['Total Sales Revenue','Cost of goods sold','Gross profit','Operating expenses','Operating profit','Other income','Other expenses','Net profit / loss'];
  const amounts=measures(summary),comparative=previous?measures(previous):[];
  const nums=compareColumns(period,prior);
  const sections=[
    {title:ui('Profit and loss'),columns:[ui('Measure'),...nums],rows:labels.map((l,i)=>[ui(l),...compareValues(amounts[i],comparative[i],!!prior)]),
      rowKinds:labels.map((_,i)=>i===7?'total':[2,4].includes(i)?'subtotal':null),filter:false},
    {title:ui('Account detail'),columns:[...textColumns('Section','Account number','Account name'),...nums],rows:accountComparison(incomeGroups(summary),previous&&incomeGroups(previous),prior),filter:true},
  ];
  const ledger=verifiedLines(snapshot,period),detail=journalActivity(snapshot,period,PL_TYPES,ledger);
  if(detail)sections.push(detail);
  const evidence=salesEvidenceSection(summary,ledger,period);
  if(evidence)sections.push(evidence);
  const report=withWorkbook(document,period,prior,sections),d=snapshot?.depreciation;
  const warnings=[];
  if(recurring?.pending_count>0||recurring?.pending_total>0)warnings.push(ui('Unposted recurring charges')+' · '+(recurring.pending_total||0)+' XAF');
  if(d?.pending_count>0||d?.pending_total>0)warnings.push(ui('Unposted depreciation')+' · '+(d.pending_total||0)+' XAF');
  if(d?.disabled)warnings.push(ui('Automatic posting is disabled in this environment.'));
  if(d?.issues?.length)warnings.push(ui('Depreciation issues')+' · '+d.issues.length);
  if(warnings.length)report.workbookNotice=warnings.join('  |  ');
  return report;
}

export function closingBalances(activity){
  return Object.fromEntries(Object.entries(activity||{}).map(([id,a])=>[id,{debit:Math.max(0,a.closing||0),credit:Math.max(0,-(a.closing||0))}]));
}
function positionGroups(p){
  return [['Assets',p.assets],['Liabilities',p.liabilities],['Equity',p.equity]];
}
function fixedAssetWorkbook(current, previous, prior) {
  const key = row => row.account.id;
  const rowsById = values => new Map((values?.rows || []).map(row => [key(row), row]));
  const now = rowsById(current), before = rowsById(previous);
  const rows = [...new Map([...before, ...now]).values()];
  const columns = [...textColumns('Account number', 'Account name'), money('Gross cost'), money('Accumulated Depreciation'),
    money('Net Book Value')];
  if (prior) columns.push({label: ui('Net Book Value') + ' · ' + prior.to, type: 'money'}, money('Change'));
  return {title: ui('Fixed assets'), columns, filter: true, rows: rows.map(row => {
    const item = now.get(key(row)), old = before.get(key(row)), net = item?.net || 0;
    return [row.account.account_number || '', row.unallocated ? ui('Unallocated depreciation') : row.account.name,
      item?.gross || 0, item?.depreciation || 0, net, ...(prior ? [old?.net || 0, rounded(net - (old?.net || 0))] : [])];
  })};
}
export function balanceWorkbook(document,period,position,snapshot,prior=null,previous=null,currentAssets=null,priorAssets=null){
  const nums=compareColumns(period,prior,true);
  const measures=p=>[p.totalAssets,p.totalLiabilities,p.recordedEquity,p.earnings,p.totalEquity,p.funding,p.difference];
  const labels=['Total assets','Total liabilities','Recorded equity','Profit or loss awaiting transfer to retained earnings','Total equity','Total liabilities & equity','Reconciliation difference'];
  const amounts=measures(position),comparative=previous?measures(previous):[];
  const sections=[
    {title:ui('Balance sheet'),columns:[ui('Measure'),...nums],rows:labels.map((l,i)=>[ui(l),...compareValues(amounts[i],comparative[i],!!prior)]),
      rowKinds:['total','subtotal',null,null,'subtotal','total','total'],filter:false},
    {title:ui('Account detail'),columns:[...textColumns('Section','Account number','Account name'),...nums],rows:accountComparison(positionGroups(position),previous&&positionGroups(previous),prior),filter:true},
  ];
  if(currentAssets?.rows.length || priorAssets?.rows.length) sections.splice(1,0,fixedAssetWorkbook(currentAssets,priorAssets,prior));
  const ledger=verifiedLines(snapshot,period);
  if(ledger){
    const totals=new Map();
    for(const line of ledger){
      const row=totals.get(line.account_id)||{opening:0,debit:0,credit:0};
      if(line.journal.entry_date<period.from)row.opening+=line.debitCents-line.creditCents;
      else{row.debit+=line.debitCents;row.credit+=line.creditCents;}
      totals.set(line.account_id,row);
    }
    const rows=snapshot.accounts.flatMap(a=>{
      const row=totals.get(a.id);
      if(!row||!row.opening&&!row.debit&&!row.credit)return [];
      const closing=row.opening+row.debit-row.credit;
      return [[a.account_number||'',a.name,Math.max(0,row.opening)/100,Math.max(0,-row.opening)/100,row.debit/100,row.credit/100,Math.max(0,closing)/100,Math.max(0,-closing)/100]];
    });
    sections.push({title:ui('Account movement'),columns:[...textColumns('Account number','Account name'),...['Opening debit','Opening credit','Period debit','Period credit','Closing debit','Closing credit'].map(money)],rows,filter:true});
    sections.push(journalActivity(snapshot,period,null,ledger));
  }
  const report=withWorkbook(document,period,null,sections);
  report.period={to:period.to};
  report.metadata.push([ui('Detail period'),rangeText(period)]);
  if(prior)report.metadata.push([ui('Comparison as at'),prior.to]);
  if(position.difference||position.unclassified){
    const warnings=[];
    if(position.difference)warnings.push(ui('Reconciliation difference')+' · '+position.difference+' XAF');
    if(position.unclassified)warnings.push(ui('Unclassified balances')+' · '+position.unclassified);
    report.workbookNotice=warnings.join('  |  ');
  }
  return report;
}
export function positionForActivity(accounts,activity){return financialPosition(accounts,closingBalances(activity));}

function cashMeasures(r){
  const groups=new Map(r.activities.map(a=>[a.key,a]));
  const rows=[['Opening cash',r.opening,'total'],['Opening balance imports',r.opening_adjustments||0,null]];
  for(const [key,receipts,payments,net] of [
    ['operating','Operating receipts','Operating payments','Net cash from operating activities'],
    ['investing','Investing receipts','Investing payments','Net cash from investing activities'],
    ['financing','Financing receipts','Financing payments','Net cash from financing activities'],
  ]){
    const a=groups.get(key);
    rows.push([receipts,a?.inflow??0,null],[payments,a?.outflow??0,null],[net,a?.net??0,'subtotal']);
  }
  rows.push(['Needs classification',groups.get('unclassified')?.net??0,null],['Net change in cash',r.net,'subtotal'],
    ['Closing cash',r.closing,'total'],['Reconciliation difference',r.reconciliation_difference,'subtotal'],['Internal transfers (excluded)',r.internal_transfers||0,null]);
  return rows;
}
export function cashFlowWorkbook(document,report,comparison=null){
  const period={from:report.from,to:report.to},prior=comparison&&{from:comparison.from,to:comparison.to};
  const amounts=cashMeasures(report),before=comparison?cashMeasures(comparison):[];
  const summary={title:ui('Cash flow statement'),columns:[ui('Measure'),...compareColumns(period,prior)],
    rows:amounts.map(([label,value],i)=>[ui(label),...compareValues(value,before[i]?.[1],!!comparison)]),
    rowKinds:amounts.map(row=>row[2]),filter:false};
  const operations={title:ui('Cash flow by operation'),filter:true,columns:[...textColumns('Activity','Operation'),money('Receipts'),money('Payments'),money('Net cash')],rows:[]};
  for(const activity of report.activities){
    for(const op of activity.operations??cashFlowOperations(activity.rows||[]))operations.rows.push([ui(activity.label),ui(op.label),op.inflow,op.outflow,op.net]);
  }
  const cash={title:ui('Cash accounts'),columns:[...textColumns('Account number','Account name'),money('Opening cash'),money('Opening balance imports'),money('Inflow'),money('Outflow'),money('Closing cash')],
    rows:report.components.map(c=>[c.number,c.name,c.opening,c.opening_adjustments||0,c.inflow,c.outflow,c.closing]),filter:true};
  const history={title:ui('Complete cash history'),columns:[dateColumn('Date'),...textColumns('Journal','Description','Reference','Source','Cash accounts','Counterpart accounts'),money('Inflow'),money('Outflow'),money('Internal transfer'),ui('Activity / classification'),ui('Review')],
    rows:report.history.map(h=>[h.date,h.journal_number,h.description,h.reference,h.source,h.cash_accounts.join(', '),h.counterpart_accounts.join(', '),h.inflow,h.outflow,h.internal_transfer||0,cashFlowAllocationText(h),h.review||'']),filter:true};
  const allocations={title:ui('Cash allocation detail'),columns:[dateColumn('Date'),...textColumns('Journal','Activity','Operation','Account number','Account name'),money('Receipts'),money('Payments')],
    rows:report.history.flatMap(h=>(h.allocations||[]).map(a=>[h.date,h.journal_number,ui(report.activities.find(group=>group.key===a.activity)?.label||a.activity),
      ui(a.label),a.account_number||'',a.account_name||'',a.inflow,a.outflow])),filter:true};
  const spending={title:ui('Cash spent by purpose'),filter:true,columns:[...textColumns('Purpose','Operation'),money('Payments')],
    rows:cashSpending(report).map(item=>[item.purpose,ui(item.label),item.outflow])};
  const sections=[summary,operations,cash,history,allocations,spending];
  if(report.issues?.length)sections.push({title:ui('Items to review'),columns:[ui('Review')],rows:report.issues.map(i=>[typeof i==='string'?i:i.message||JSON.stringify(i)]),filter:true});
  const book=withWorkbook(document,period,prior,sections);
  if(report.issues?.length)book.workbookNotice=ui('Items to review')+' · '+report.issues.length;
  return book;
}
