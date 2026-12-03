import test from 'node:test';
import assert from 'node:assert/strict';
import {documentRegisterSections,partyStatementSections,treasuryRegisterSections} from '../src/lib/operational-workbooks.js';

test('filtered bills retain the payee, source, actual paid amount and dated numeric balances',()=>{
  const bills=[
    {bill_number:'0007',supplier_name:'Supplier',po_number:'PO-12',bill_date:'2026-11-04',due_date:'2026-11-10',status:'partially_paid',total:'1000',amount_paid:'350',balance:'650',journal_id:'journal'},
    {bill_number:'0008',supplier_name:'Supplier',opening_batch_id:'opening',status:'cancelled',total:100,balance:100},
  ];
  const [summary,detail]=documentRegisterSections(bills,'supplier','2026-11-20');
  assert.deepEqual(summary.rows.map(r=>r.slice(1)),[[1,650],[1,650]]);
  assert.deepEqual(detail.rows[0],['0007','Supplier','2026-11-04','2026-11-10','partially_paid','','PO-12',1000,350,650,'journal']);
  assert.equal(detail.rows[1][5],'Opening balance');assert.equal(detail.rows[1][8],null);
  assert.deepEqual(detail.columns.slice(2,4).map(c=>c.type),['date','date']);
  assert.deepEqual(documentRegisterSections([],'customer','2026-11-20')[1].rows,[]);
});

test('party statement preserves carry-forward separately from period activity and a negative closing balance',()=>{
  const [summary,detail]=partyStatementSections([
    {date:'2026-11-01',ref:'0001',description:'Invoice',charge:60,credit:0,balance:100},
    {date:'2026-11-30',ref:'0002',description:'Receipt',charge:0,credit:120,balance:-20},
  ],40,-20);
  assert.deepEqual(summary.rows.map(r=>r[1]),[40,60,120,-20]);
  assert.deepEqual(detail.rows.map(r=>r[5]),[100,-20]);
  assert.equal(detail.rows.length,2);assert.equal(detail.columns[0].type,'date');
});

test('treasury direction follows actual receipt, expense and transfer types without turning an unknown type into a disbursement',()=>{
  const rows=[['receipt','101.50'],['expense','40'],['transfer_in',20],['transfer_out',20],['legacy',9]].map(([transaction_type,amount],i)=>({
    transaction_type,amount,transaction_number:'TX-'+i,reference:'000'+i,journal_id:'J-'+i,
  }));
  const [summary,detail]=treasuryRegisterSections(rows);
  assert.deepEqual(summary.rows.map(r=>r[1]),[101.5,40,20,20,9,61.5]);
  assert.equal(summary.rows.at(-1)[0],'Net classified movement');
  assert.deepEqual(detail.rows.map(r=>r.slice(9,12)),[[101.5,101.5,null],[40,null,40],[20,20,null],[20,null,20],[9,null,null]]);
  assert.equal(detail.rows[0][5],'0000');assert.equal(detail.rows[0].at(-1),'J-0');
});
