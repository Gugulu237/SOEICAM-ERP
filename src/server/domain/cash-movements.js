import {audit,postJournal,round2} from './field-ops.js';
import {journalCents} from './journal-validation.js';

export const savingsAccountTypes=['cash','petty_cash','bank','mobile_money'];
export const isSavingsMovement=row=>row.source==='daily_savings'&&row.transaction_type==='transfer_out' ||
  row.source==='capital_injection'&&row.transaction_type==='receipt';

const movementNumber=prefix=>prefix+'-'+crypto.randomUUID().slice(0,12).toUpperCase();
const journalLine=(ledger,debit,credit)=>({account_id:ledger.id,debit,credit});
const optionalText=(value,limit)=>{
  if(value==null)return '';
  if(typeof value!=='string'||value.length>limit)throw Error('Enter a shorter receipt reference or memo.');
  return value.trim();
};

// A pair of treasury movements shares one GL posting and one saved document.
// Capital has one treasury movement, with the other journal line in equity.
export async function postCashMovement(svc,{from,to,credit,source,amount,date,description,reference,key,user,actor,proof,intent}) {
  const stores=svc.entities,first=from||to;
  const transaction_number=movementNumber(from?'TRF':'CAP');
  const memo=description || (from?'Daily savings transfer':'Share capital deposit');
  const common={amount,transaction_date:date,description:memo,source,source_document_number:transaction_number,reference:reference||transaction_number,created_by:user.id};
  const primary=await stores.TreasuryTransaction.create({...common,transaction_number,
    treasury_account_id:first.id,treasury_account_name:first.name,
    transaction_type:from?'transfer_out':'receipt',cashier_request_key:key,
    ...(from&&{counterparty_account_id:to.id,counterparty_account_name:to.name}),
    ...(proof&&{receipt_url:proof,savings_intent:intent})});
  const title=from?'Transfer '+from.name+' to '+to.name:'Capital deposit to '+to.name;
  const {journal}=await postJournal(svc,{entryDate:date,description:title+(description?' · '+description:''),
    sourceModule:'treasury',sourceDocumentType:'TreasuryTransaction',sourceDocumentId:primary.id,userId:user.id,
    lines:[journalLine(to.ledger,amount,0),journalLine(credit,0,amount)]});
  const linked={journal_id:journal.id,journal_number:journal.journal_number};
  if(proof)await stores.JournalEntry.update(journal.id,{savings_receipt_uri:proof});
  const transaction=await stores.TreasuryTransaction.update(primary.id,linked);
  if(from){
    await stores.TreasuryTransaction.create({...common,...linked,transaction_number:movementNumber('TRF'),
      treasury_account_id:to.id,treasury_account_name:to.name,counterparty_account_id:from.id,
      counterparty_account_name:from.name,transaction_type:'transfer_in',source_document_id:primary.id});
    await stores.TreasuryAccount.update(from.id,{balance:round2(Number(from.balance||0)-amount)});
  }
  await stores.TreasuryAccount.update(to.id,{balance:round2(Number(to.balance||0)+amount)});
  await audit(svc,{action:from?'treasury_transfer':'capital_injection',module:'cashier',entityType:'TreasuryTransaction',
    entityId:primary.id,userId:user.id,description:actor+' recorded '+title+' · '+amount+' XAF · '+journal.journal_number});
  return {transaction};
}

async function savingsAccount(stores,id){
  const account=typeof id==='string'&&id?await stores.TreasuryAccount.get(id):null;
  if(!account||account.is_active!==true||!savingsAccountTypes.includes(account.account_type)||
    account.currency&&account.currency!=='XAF'||!Number.isFinite(Number(account.balance)))
    throw Error('Select an active XAF treasury account.');
  const ledger=account.gl_account_id&&await stores.Account.get(account.gl_account_id);
  if(!ledger||ledger.is_active!==true||ledger.is_posting===false||ledger.account_type!=='asset'||
    ledger.normal_balance!=='debit'||ledger.currency&&ledger.currency!=='XAF'||!Number.isFinite(Number(ledger.balance)))
    throw Error('Choose a treasury account linked to an active XAF asset ledger.');
  return {...account,ledger};
}

export async function recordSavings(client,user,body,date,key,actor){
  const svc=client.asServiceRole,stores=svc.entities,capital=body.kind==='capital';
  if(!capital&&body.kind!=='transfer')throw Error('Choose a transfer or a capital deposit.');
  if(capital&&body.accountId)throw Error('Capital deposits have no source treasury account.');
  const amount=journalCents(body.amount)/100;
  if(!amount)throw Error('Enter an amount greater than zero.');
  const reference=optionalText(body.reference,200),description=optionalText(body.description,500);
  if(!body.receiptFileUri)throw Error('Attach the savings receipt before posting.');
  const intent=JSON.stringify([body.kind,body.accountId||'',body.toAccountId,amount,date,reference,description,body.receiptFileUri]);
  const [previous]=await stores.TreasuryTransaction.filter({cashier_request_key:key},'id',1);
  if(previous){
    if(previous.savings_intent!==intent || !previous.journal_id)throw Object.assign(Error('This request was already used for different details.'),{status:409});
    return {transaction:previous,reused:true};
  }
  const proof=await client.validateTreasuryReceipt(body.receiptFileUri);
  if(!proof)throw Error('Attach a valid private savings receipt.');
  const [used]=await stores.TreasuryTransaction.filter({receipt_url:proof},'id',1);
  if(used)throw Error('This receipt has already been used for a cash movement.');
  const to=await savingsAccount(stores,body.toAccountId);
  const from=capital?null:await savingsAccount(stores,body.accountId);
  let credit;
  if(from){
    if(from.id===to.id || from.ledger.id===to.ledger.id)throw Error('Select two accounts with different treasury ledgers.');
    if(amount>Number(from.balance)||amount>Number(from.ledger.balance))throw Error('Insufficient funds in the source account.');
    credit=from.ledger;
  }else{
    const accounts=await stores.Account.filter({account_number:'3100'},'id',2);
    credit=accounts[0];
    if(accounts.length!==1||credit.is_active!==true||credit.is_posting===false||credit.account_type!=='equity'||
       credit.normal_balance!=='credit'||credit.currency&&credit.currency!=='XAF')throw Error('Configure 3100 Share Capital as an active equity posting account.');
  }
  return postCashMovement(svc,{from,to,credit,source:capital?'capital_injection':'daily_savings',
    amount,date,description,reference,key,user,actor,proof,intent});
}
