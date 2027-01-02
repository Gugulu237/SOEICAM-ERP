import {ui} from './i18n.js';
import {isOpenCustomerInvoice} from './customer-receipt-status.js';
import {isUnpaidSupplierBill} from './purchase-workspace.js';
import {businessDate} from './business-date.js';

const money = label => ({label:ui(label),type:'money'});
const date = label => ({label:ui(label),type:'date'});
const labels = values => values.map(label=>ui(label));
function amount(value) {
  if (value === null || value === undefined || value === '') return null;
  const n=Number(value);
  if (!Number.isFinite(n)) throw Error('Review the recorded amount before exporting.');
  return n;
}
const sum = values => values.reduce((total,value)=>total+Math.round((amount(value) || 0)*100),0)/100;

export function documentRegisterSections(records, type, asOf=businessDate()) {
  const customer = type === 'customer';
  const open = records.filter(customer ? isOpenCustomerInvoice : isUnpaidSupplierBill);
  const pastDue = open.filter(r=>r.due_date && r.due_date < asOf);
  return [
    {title:ui('Summary'),filter:false,columns:[ui('Measure'),ui('Documents'),money('Current balance')],
      rows:[[ui('Outstanding'),open.length,sum(open.map(r=>r.balance))],
        [ui('Overdue'),pastDue.length,sum(pastDue.map(r=>r.balance))]]},
    {title:ui(customer?'Customer invoices':'Supplier bills'),filter:true,
      columns:[ui(customer?'Invoice #':'Bill #'),ui(customer?'Customer':'Supplier'),date(customer?'Invoice date':'Bill date'),
        date('Due date'),...labels(['Status','Source','Reference']),money('Total'),money('Paid'),money('Current balance'),ui('Journal ID')],
      rows:records.map(r=>[customer?r.invoice_number:r.bill_number,customer?r.customer_name:r.supplier_name,customer?r.invoice_date:r.bill_date,r.due_date,
        r.status,r.opening_batch_id?ui('Opening balance'):r.accounting_source||'',customer?r.order_number||r.sale_number||r.reference:r.po_number||r.reference,
        amount(r.total),amount(r.amount_paid),amount(r.balance),r.journal_number||r.journal_id])},
  ];
}

export function partyStatementSections(rows,opening,closing) {
  return [
    {title:ui('Summary'),filter:false,columns:[ui('Measure'),money('Amount')],
      rows:[[ui('Opening balance'),opening],[ui('Charges'),sum(rows.map(r=>r.charge))],
        [ui('Payments'),sum(rows.map(r=>r.credit))],[ui('Closing balance'),closing]],rowKinds:['','','','total']},
    {title:ui('Transactions'),filter:true,columns:[date('Date'),...labels(['Reference','Description']),money('Charge'),money('Payment'),money('Running balance')],
      rows:rows.map(r=>[r.date,r.ref,r.description,r.charge,r.credit,r.balance])},
  ];
}

export function treasuryDirection(type) {
  if (type === 'receipt' || type === 'transfer_in') return 1;
  if (type === 'expense' || type === 'transfer_out') return -1;
  return 0;
}

export function treasuryRegisterSections(records) {
  const totalFor = type => sum(records.filter(t=>t.transaction_type===type).map(t=>t.amount));
  const unknown=records.filter(t=>!treasuryDirection(t.transaction_type));
  const net=sum(records.map(t=>treasuryDirection(t.transaction_type)*(amount(t.amount)||0)));
  const summary=[[ui('Receipts'),totalFor('receipt')],[ui('Disbursements'),totalFor('expense')],
    [ui('Transfers in'),totalFor('transfer_in')],[ui('Transfers out'),totalFor('transfer_out')]];
  if(unknown.length)summary.push([ui('Unclassified movement'),sum(unknown.map(t=>t.amount))]);
  summary.push([ui(unknown.length?'Net classified movement':'Net movement'),net]);
  return [
    {title:ui('Summary'),filter:false,columns:[ui('Transaction type'),money('Amount')],
      rows:summary,rowKinds:summary.map((_,i)=>i===summary.length-1?'total':'')},
    {title:ui('Treasury transactions'),filter:true,columns:[date('Date'),...labels(['Transaction number','Treasury account','Transaction type','Description','Reference','Source document','Payee','Counterparty account']),money('Amount'),money('Inflow'),money('Outflow'),ui('Journal ID')],
      rows:records.map(t=>{
        const direction=treasuryDirection(t.transaction_type),value=amount(t.amount);
        return [t.transaction_date,t.transaction_number,t.treasury_account_name,t.transaction_type,t.description,t.reference,t.source_document_number||t.source_document_id,t.payee,t.counterparty_account_name||t.expense_account_name,
          value,direction===1?value:null,direction===-1?value:null,t.journal_id];
      })},
  ];
}
