import test from 'node:test';
import assert from 'node:assert/strict';
import {ledgerDocument,trialDocument,journalRegisterDocument,journalDetailDocument} from '../src/lib/journal-report-documents.js';

const header=(id,status,debit)=>({id,journal_number:id,entry_date:'2026-11-30',status,total_debit:debit,total_credit:debit});
const line=(journal_id,account_number,debit,credit)=>({journal_id,account_id:account_number,account_number,debit,credit});

test('selected register shows all matching journals and details in displayed journal order while posted totals exclude drafts',()=>{
  const entries=[header('D','draft',5),header('R','reversed',25.5),header('P','posted',13)];
  const lines=[line('P','0010',13,0),line('D','0001',5,0),line('R','0010',25.5,0),line('P','0020',0,13),line('R','0020',0,25.5)];
  const filters={from:'2026-11-01',to:'2026-11-30',status:'all',source:'payroll',q:'November'};
  const report=journalRegisterDocument(filters,entries,lines);
  const [summary,register,details]=report.workbookSections;
  assert.deepEqual(report.period,{from:filters.from,to:filters.to});
  assert.equal(report.metadata.find(([label])=>label==='Search')[1],'November');
  assert.deepEqual(register.rows.map(row=>row[0]),['D','R','P']);
  assert.deepEqual(details.rows.map(row=>row[1]),['D','R','R','P','P']);
  assert.deepEqual(details.rows[1].slice(-2),[25.5,0]);
  assert.equal(details.rows[1][3],'0010');
  assert.deepEqual(summary.totals[0].slice(1),[2,38.5,38.5]);
  assert.throws(()=>journalRegisterDocument(filters,entries,lines.slice(0,-1)),/incomplete|balance/);
  assert.equal(journalRegisterDocument(filters,entries).workbookSections,undefined);
  const pdf=journalDetailDocument(entries[2],lines.filter(row=>row.journal_id==='P'));
  assert.deepEqual(pdf.sections[0].totals[0].slice(-2),[13,13]);
});

test('selected ledger and trial balance retain their accounting values, date range and source order',()=>{
  const from='2026-11-01',to='2026-11-30';
  const account={account_number:'0015',name:'Payables',normal_balance:'credit'};
  const ledger=ledgerDocument(account,from,to,50,[{debit:0,credit:12.5,debitCents:0,creditCents:1250,running:62.5,journal:{entry_date:to,journal_number:'J-5'}}],62.5);
  assert.deepEqual(ledger.workbookSections[0].rows[0],['Payables',50,0,12.5,62.5]);
  assert.deepEqual(ledger.workbookSections[1].rows[0].slice(-3),[0,12.5,62.5]);
  assert.equal(ledger.workbookSections[1].totals.at(-1).at(-1),62.5);
  const fields=['openingDebit','openingCredit','periodDebit','periodCredit','closingDebit','closingCredit'];
  const totals={openingDebit:50,openingCredit:50,periodDebit:12.5,periodCredit:12.5,closingDebit:62.5,closingCredit:62.5};
  const trial=trialDocument(from,to,[{...totals,account_number:'0015',name:'Payables'}],totals,fields);
  assert.deepEqual(trial.workbookSections[0].rows.map(row=>row.at(-1)),[0,0,0]);
  assert.equal(trial.sections[0].rows[0][0],'0015');
  assert.deepEqual(trial.sections[0].totals[0].slice(2),Object.values(totals));
});

test('journal line export pages only through the selected document IDs',async()=>{
  const {build}=await import('esbuild');
  const bundled=await build({entryPoints:['src/lib/journal-register.js'],bundle:true,format:'esm',platform:'node',write:false,
    plugins:[{name:'selected-journal-export',setup(builder){
      builder.onResolve({filter:new RegExp('^@/api/erpClient$')},()=>({path:'client',namespace:'fixture'}));
      builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const erp={entities:{JournalLine:{filter:(...args)=>globalThis.__reportLinesFilter(...args)}}};'}));
    }}]});
  const {loadJournalExportLines}=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
  const journals=Array.from({length:101},(_,i)=>({id:'JV-'+i}));
  const calls=[];
  globalThis.__reportLinesFilter=async(query,options)=>{
    const ids=query.journal_id.$in;calls.push({ids,cursor:options.cursor});
    if(ids.length===100&&!options.cursor)return {items:[{journal_id:ids[0]}],has_more:true,next_cursor:'more'};
    return {items:[{journal_id:ids.at(-1)}],has_more:false};
  };
  try{
    assert.deepEqual((await loadJournalExportLines(journals)).map(line=>line.journal_id),['JV-0','JV-99','JV-100']);
    assert.deepEqual(calls.map(call=>[call.ids.length,call.cursor]),[[100,undefined],[100,'more'],[1,undefined]]);
    assert.deepEqual(calls[2].ids,['JV-100']);
  }finally{delete globalThis.__reportLinesFilter;}
});
