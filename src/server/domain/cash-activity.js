import {canUseTreasury,visibleTreasuryDocuments} from '../../lib/treasury-access.js';
import {rowsByIds} from './commercial-workspace.js';

const paymentTypes = {customer_receipt:'customer_payment', supplier_payment:'supplier_payment', payroll:'salary_payment'};
const entitiesBySource = new Map([
  ['customer_receipt','Payment'], ['supplier_payment','Payment'], ['payroll','Payment'],
  ['cash_sale','Invoice'], ['request','ExpenseRequest'], ['petty_cash','ExpenseRequest'],
  ['cash_handover','CashHandover'], ['asset_acquisition','FixedAsset'], ['asset_disposal','FixedAsset'],
]);

const firstText = (...values) => values.find(value => typeof value === 'string' && value.trim())?.trim() || '';
const activityFields = 'id transaction_number treasury_account_id treasury_account_name transaction_type amount transaction_date description source journal_id'.split(' ');

function sourceDetails(movement,record,role) {
  if (!record) return {};
  switch (entitiesBySource.get(movement.source)) {
    case 'Payment': {
      if (record.payment_type !== paymentTypes[movement.source]) return {};
      // A cashier can identify a cash payment. Linked purchase-order records
      // are restricted to administrators, as in the supplier-payment register.
      const purchaseDocuments = record.po_id && role!=='admin' ? [] : [record.bill_number,record.po_number];
      return {party:record.party_name,number:record.payment_number,reference:firstText(record.cashier_receipt_reference,record.reference),
        memo:record.notes,invoiceNumbers:firstText(record.invoice_numbers),
        documents:[...purchaseDocuments,...firstText(record.invoice_numbers).split(','),
          ...(Array.isArray(record.receipt_allocations)?record.receipt_allocations.map(a=>a?.invoice_number):[])]};
    }
    case 'Invoice':
      return {party:record.customer_name,number:record.invoice_number,reference:record.receipt_reference};
    case 'ExpenseRequest':
      return {party:record.payee,number:record.request_number,memo:record.title};
    case 'CashHandover':
      return {party:record.commercial_name,number:record.handover_number};
    case 'FixedAsset':
      return {number:record.asset_number,memo:record.name};
    default:
      return {};
  }
}

function projectedMovement(movement, source, journal, otherAccount) {
  const description = firstText(movement.memo,movement.description);
  const document = firstText(movement.source_document_number,source.number);
  const party = firstText(movement.payee,movement.customer_name,source.party);
  // Some older suppliers' movements stored only "voucher: supplier". The
  // original cash payment holds the purpose entered alongside that voucher.
  const generatedPaymentMemo = movement.source === 'supplier_payment' && description === document + ': ' + party;
  const generatedReceiptMemo = movement.source === 'customer_receipt' && description === ('Customer receipt ' + (source.invoiceNumbers || '')).trim();
  const memo = firstText(movement.memo,(generatedPaymentMemo || generatedReceiptMemo) && source.memo,description,source.memo,
    journal?.description,movement.expense_account_name);
  // Earlier postings sometimes copied their internal voucher into reference.
  // A distinct receipt reference recorded on the source is more useful there.
  const savedReference = firstText(movement.reference);
  const reference = firstText(savedReference !== document && savedReference !== movement.transaction_number && savedReference,
    source.reference,savedReference);
  const relatedDocuments = [...new Set((source.documents || []).map(value=>firstText(value)).filter(value=>value && value!==document))];
  return {...Object.fromEntries(activityFields.map(field=>[field,movement[field]])),memo,reference,party_name:party,
    source_document_number:document, related_document_numbers:relatedDocuments,
    journal_number:firstText(movement.journal_number,journal?.journal_number),counterparty_account_name:otherAccount};
}

// Only follow explicit links on the cash movements visible to this user. A
// matching amount, date or free-text reference is insufficient to identify a source.
export async function cashActivityRows(stores,movements,role,accounts) {
  if (!movements.length) return [];
  const idsByEntity = new Map();
  for (const movement of movements) {
    const entity = entitiesBySource.get(movement.source);
    if (!entity || !movement.source_document_id) continue;
    if (!idsByEntity.has(entity)) idsByEntity.set(entity,[]);
    idsByEntity.get(entity).push(movement.source_document_id);
  }
  idsByEntity.set('JournalEntry',movements.map(row=>row.journal_id));
  const documents = new Map(await Promise.all([...idsByEntity].map(async ([entity,ids])=>{
    const linked = await rowsByIds(stores[entity],'id',ids);
    return [entity,new Map(visibleTreasuryDocuments(role,linked,accounts).map(row=>[row.id,row]))];
  })));
  const byAccountId = new Map(accounts.map(account=>[account.id,account]));
  const byAccountName = new Map(accounts.map(account=>[account.name,account]));
  return movements.map(movement=>{
    const document = documents.get(entitiesBySource.get(movement.source))?.get(movement.source_document_id);
    const source = sourceDetails(movement,document?.treasury_account_id && document.treasury_account_id!==movement.treasury_account_id ? null : document,role);
    const journal = documents.get('JournalEntry').get(movement.journal_id);
    const other = byAccountId.get(movement.counterparty_account_id) || byAccountName.get(movement.counterparty_account_name);
    const otherVisible = role==='admin' || canUseTreasury(role,other);
    const otherAccount = otherVisible ? firstText(movement.counterparty_account_name,other?.name) : '';
    // A transfer's journal narrative can name the restricted bank on its other leg.
    const restrictedTransfer = !otherVisible && ['transfer_in','transfer_out'].includes(movement.transaction_type);
    return projectedMovement(movement, source, restrictedTransfer && journal ? {journal_number:journal.journal_number} : journal, otherAccount);
  });
}
