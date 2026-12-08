import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {statementComparisonPeriod} from '../src/lib/statement-comparison.js';

const bundle=await build({entryPoints:['src/lib/financial-statement-workbooks.js'],bundle:true,platform:'node',format:'esm',write:false,
  plugins:[{name:'statement-rounding',setup(b){b.onResolve({filter:/^@\/lib\/posting$/},()=>({path:'rounding',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const round2=n=>Math.round(Number(n||0)*100)/100;'}));}}]});
const {incomeWorkbook,balanceWorkbook,positionForActivity,cashFlowWorkbook}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const dates={from:'2026-04-01',to:'2026-04-30'},prior={from:'2026-03-01',to:'2026-03-31'};
const doc={title:'Report',metadata:[],sections:[{title:'Original printable report',columns:['Value'],rows:[]}]};
const accounts=[{id:'cash',name:'Cash',account_number:'1000',account_type:'asset'},{id:'rev',name:'Sales',account_number:'7000',account_type:'revenue'}];
const snapshot={accounts,journalsById:{opening:{id:'opening',entry_date:'2026-03-12',status:'posted'},sale:{id:'sale',entry_date:'2026-04-05',status:'posted',journal_number:'JV-12',description:'Invoice',source_module:'sales'}},
  lines:[{journal_id:'opening',account_id:'cash',debit:100},{journal_id:'opening',account_id:'rev',credit:100},{journal_id:'sale',account_id:'cash',debit:80},{journal_id:'sale',account_id:'rev',credit:80}]};
test('comparative periods preserve the calendar month, leap year and exact custom interval',()=>{
  assert.deepEqual(statementComparisonPeriod(dates,'previous'),prior);
  assert.deepEqual(statementComparisonPeriod({from:'2025-02-01',to:'2025-02-28'},'year'),{from:'2024-02-01',to:'2024-02-29'});
  assert.deepEqual(statementComparisonPeriod({from:'2026-04-04',to:'2026-04-07'},'previous'),{from:'2026-03-31',to:'2026-04-03'});
  assert.equal(statementComparisonPeriod(dates,'none'),null);
});
test('P&L workbook compares the approved statement amounts while keeping journal detail to its selected dates',()=>{
  const income=n=>({revenue:[{...accounts[1],amount:n}],cogs:[],expenses:[],otherIncome:[],otherExpenses:[],totalRevenue:n,totalCogs:0,grossProfit:n,totalExpenses:0,operatingProfit:n,net:n});
  const report=incomeWorkbook(doc,dates,income(80),snapshot,prior,income(100),{pending_count:1,pending_total:75}),[summary,accountsSheet,journals]=report.workbookSections;
  assert.match(report.workbookNotice,/75 XAF/);
  assert.deepEqual(summary.rows.at(-1).slice(1),[80,100,-20]);assert.equal(summary.rowKinds.at(-1),'total');
  assert.deepEqual(accountsSheet.rows[0].slice(-3),[80,100,-20]);assert.equal(journals.rows.length,1);assert.equal(journals.rows[0][0],'2026-04-05');
  assert.equal(journals.columns[0].type,'date');assert.deepEqual(report.sections,doc.sections);
});
test('sales account detail reconciles to the displayed sales basis in both periods with supporting journal evidence',()=>{
  const income=(sales,adjustment)=>({revenue:[{...accounts[1],amount:sales}],cogs:[],expenses:[],otherIncome:[],otherExpenses:[],
    basis:'vat_included',salesVat:adjustment,totalRevenue:sales+adjustment,totalCogs:0,grossProfit:sales+adjustment,totalExpenses:0,operatingProfit:sales+adjustment,net:sales+adjustment});
  const current={...income(80,16),salesPresentationEvidence:{accountIds:['output'],journalIds:['sale']}};
  const detail={...snapshot,accounts:[...accounts,{id:'output',account_number:'4430',name:'Output liability',account_type:'liability'}],
    lines:[...snapshot.lines.map(line=>line.journal_id==='sale'&&line.account_id==='cash'?{...line,debit:96}:line),
      {journal_id:'sale',account_id:'output',credit:16}]};
  const book=incomeWorkbook(doc,dates,current,detail,prior,income(100,5)),[headline,accountsSheet,,evidence]=book.workbookSections;
  const sales=accountsSheet.rows.filter(row=>row[0]==='Revenue');
  assert.deepEqual(sales.map(row=>row.slice(1)),[['7000','Sales',80,100,-20],['','Sales presentation adjustment (non-posting)',16,5,11]]);
  assert.deepEqual([3,4,5].map(i=>sales.reduce((n,row)=>n+row[i],0)),headline.rows[0].slice(1));
  assert.equal(evidence.rows.length,1);assert.equal(evidence.rows[0][1],'JV-12');assert.equal(evidence.rows[0].at(-1),16);
});
test('balance sheet compares as-of closing values and explains the opening balance in the account movement schedule',()=>{
  const current=positionForActivity(accounts,{cash:{closing:180},rev:{closing:-180}}),previous=positionForActivity(accounts,{cash:{closing:100},rev:{closing:-100}});
  const report=balanceWorkbook(doc,dates,current,snapshot,prior,previous),[summary,accountsSheet,movements,journals]=report.workbookSections;
  assert.deepEqual(report.period,{to:dates.to});assert.ok(report.metadata.some(([,v])=>v.includes(dates.from)));
  assert.deepEqual(summary.rows[0].slice(1),[180,100,80]);assert.deepEqual(summary.rows.at(-1).slice(1),[0,0,0]);assert.equal(summary.columns[1].label,dates.to);
  assert.deepEqual(accountsSheet.rows[0].slice(-3),[180,100,80]);
  assert.deepEqual(movements.rows[0].slice(2),[100,0,80,0,180,0]);assert.equal(journals.rows.length,2);
});
test('cash flow workbook carries the direct-method activities, reconciliation and allocated source journals',()=>{
  const cash={...dates,opening:100,opening_adjustments:10,closing:130,internal_transfers:4,net:20,reconciliation_difference:0,
    activities:[{key:'operating',label:'Operating activities',inflow:20,outflow:0,net:20,operations:[{label:'Collections',inflow:20,outflow:0,net:20}]}],
    components:[{number:'1000',name:'Cash',opening:100,opening_adjustments:10,inflow:20,outflow:0,closing:130}],
    history:[{date:'2026-04-05',journal_number:'JV-12',description:'Receipt',source:'sales',reference:'ABC',cash_accounts:['Cash'],counterpart_accounts:['Receivable'],
      inflow:20,outflow:0,allocations:[{activity:'operating',label:'Collections',account_number:'4110',account_name:'Receivable',inflow:20,outflow:0}]}],issues:[]};
  const comparison={...cash,...prior,opening:70,opening_adjustments:0,closing:100,net:30};
  const report=cashFlowWorkbook(doc,cash,comparison),[summary,operations,accountsSheet,history,allocations]=report.workbookSections;
  assert.deepEqual(summary.rows.find(row=>row[0]==='Closing cash').slice(1),[130,100,30]);
  assert.deepEqual(summary.rows.find(row=>row[0]==='Reconciliation difference').slice(1),[0,0,0]);
  assert.equal(summary.rows.find(row=>row[0]==='Operating receipts')[1],20);
  assert.deepEqual(operations.rows[0].slice(-3),[20,0,20]);assert.equal(accountsSheet.rows[0].at(-1),130);
  assert.equal(history.rows[0][1],'JV-12');assert.deepEqual(allocations.rows[0].slice(-4),['4110','Receivable',20,0]);
});

test('the fixed asset worksheet compares dated net book values without double counting the contra ledger',()=>{
  const current=positionForActivity(accounts,{cash:{closing:80},rev:{closing:-80}});
  const previous=positionForActivity(accounts,{cash:{closing:100},rev:{closing:-100}});
  const asset={id:'machinery',account_number:'1500',name:'Machinery'};
  const at=(depreciation)=>({rows:[{account:asset,gross:500,depreciation,net:500-depreciation}]});
  const report=balanceWorkbook(doc,dates,current,null,prior,previous,at(31.25),at(12.5));
  assert.deepEqual(report.workbookSections.find(section=>section.title==='Fixed assets').rows,
    [['1500','Machinery',500,31.25,468.75,487.5,-18.75]]);
  assert.deepEqual(report.workbookSections[0].rows[0].slice(1),[80,100,-20]);
});
