import {employeeStockAction,EMPLOYEE_STOCK_ACTIONS} from '../domain/employee-stock.js';
import {centralInventoryMode} from '../domain/centralized-inventory-policy.js';
import {centralDegustationAction,CENTRAL_DEGUSTATION_ACTIONS} from '../domain/central-degustation.js';
import {outletExpiryWorkspace} from '../domain/outlet-expiry-workspace.js';
import {recordOutletExpiryReceipt} from '../domain/outlet-expiry-receipts.js';
import {outletReplacementWorkspace} from '../domain/outlet-replacement-workspace.js';
import {recordOutletReplacementDelivery} from '../domain/outlet-replacement-fulfillment.js';
import {reviewOutletReplacement} from '../domain/outlet-replacement-obligations.js';
import {accountantStockRegister} from '../domain/accountant-stock-register.js';
import {promotionExchangeReport} from '../domain/promotion-exchange-report.js';
import {customerCommissionAction,CUSTOMER_COMMISSION_ACTIONS} from '../domain/customer-commission-report.js';
import {unsoldStockReturnAction,UNSOLD_RETURN_ACTIONS} from '../domain/unsold-stock-returns.js';
import {approvalHistory} from '../domain/approval-history.js';
import {SALE_REVERSAL_ACTIONS,saleReversalAction} from '../domain/sale-reversals.js';
import {CUSTOMER_ACTIVITY_ACTIONS,customerActivityAction} from '../domain/customer-activity.js';
import {ASSEMBLY_BUILD_ACTIONS,assemblyBuildAction} from '../domain/assembly-build.js';
import {inclusiveSaleLine,STANDARD_VAT_RATE} from '../../lib/sale-vat.js';
import {approvalActionTargets} from '../domain/role-catalogue.js';
import {salesOrderAction,SALES_ORDER_ACTIONS} from '../domain/sales-orders.js';
import { CUSTOMER_REGISTRATION_ACTIONS, customerRegistrationAction } from '../domain/customer-registration.js';
import { fieldInventoryAction } from '../domain/field-stock-inventory.js';
import { isTransactionConflict } from '../transaction-errors.js';
import { INVENTORY_AUDIT_ACTIONS, inventoryAuditAction } from '../domain/inventory-audit.js';
import { WAREHOUSE_ADJUSTMENT_ACTIONS, warehouseAdjustmentAction } from '../domain/warehouse-adjustment.js';
import {businessOverview} from '../domain/business-overview.js';
import { cashFlowReport } from '../domain/cash-flow.js';
import { ASSET_ACTIONS, fixedAssetAction } from '../domain/fixed-assets.js';
import { cashierAction, CASHIER_ACTIONS } from '../domain/cashier-workspace.js';
import { productionAction } from '../domain/production-batches.js';
import { YOGURT_ACTIONS, yogurtAction } from '../domain/yogurt-production.js';
import { productionPurchaseAction } from '../domain/production-purchasing.js';
import { batchTraceAction } from '../domain/batch-trace.js';
import { reviewStockLot } from '../domain/stock-quality.js';
import { accountPosition } from '../domain/account-position.js';
import { supplierAction, SUPPLIER_ACTIONS } from '../domain/supplier-workspace.js';
import { purchaseWorkspace, purchasePaymentDecision } from '../domain/purchase-workspace.js';
import { distributionControlAction, DISTRIBUTION_ACTIONS } from '../domain/distribution-control.js';
import { saleItemPostings } from '../../lib/item-posting.js';
import { outletAction } from '../domain/outlet-workspace.js';
import { currentSupplyRun, assertRunSupplyStock } from '../domain/commercial-runs.js';
import { supplyRequestFingerprint } from '../domain/commercial-request.js';
import { saleSlipPhotos, sameSaleSlipPhotos, SALE_SLIP_POLICY } from '../domain/sale-slip.js';
import { dispatchAction } from '../domain/dispatch-operations.js';
import { stockUnit } from '../../lib/item-units.js';
import { fieldSupplyPayment } from '../../lib/commercial-daily.js';
import { employeeWorkspaceAction } from '../domain/employee-workspace.js';
import { driverDeliveryAction } from '../domain/driver-deliveries.js';
import { commercialAction, readRecords } from '../domain/commercial-workspace.js';
import { finishedProduct, periodDates } from '../domain/commercial-rules.js';
import { createClientFromRequest } from '../request-client.js';
import { commercialActor } from '../domain/commercial-actor.js';
import { normalizeSaleReplacements, combinedSupplyQuantities, validateReplacementDeclaration } from '../../lib/sale-replacements.js';
import { commercialReturnAction, postSaleReplacements } from '../domain/commercial-returns.js';
import { companySalesAction } from '../domain/company-sales.js';
import { invoiceAction, INVOICE_ACTIONS, CASHIER_INVOICE_ACTIONS } from '../domain/sales-invoices.js';
import { customerDeliveryAction,CUSTOMER_DELIVERY_ACTIONS } from '../domain/customer-delivery.js';
import {fieldSaleDeliveredCost,postedFieldSaleCost} from '../domain/field-sale-cost-proof.js';
import {
  round2, round3, today, requireStaff, getRuleAccount, getAccountByNumber,
  nextSequence, postJournal, stockIssue,
  claimField, audit,
} from '../domain/field-ops.js';

const addDays = (dateStr, days) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
};

async function loadProducts(client, ids) {
  const products = await client.entities.Product.filter({ id: { $in: ids } });
  const map = {};
  products.forEach((p) => { map[p.id] = p; });
  return map;
}

// The accounting policy for a field sale, read from the configured posting rules.
// Used both to preview the journal and to post it, so the preview cannot drift
// from what actually gets posted.
async function buildSaleJournal(client, sale, lines) {
  const delivered = await fieldSaleDeliveredCost(client.entities,sale,lines);
  const posted=sale.status==='approved_posted';
  const net = round2(sale.subtotal);
  const tax = round2(sale.tax_total);
  const cost = delivered.cost;
  // FieldSaleLine stores its net value, unlike invoice lines whose total
  // includes tax. Present the shared posting engine with its gross contract.
  // Posted retries inspect original money postings rather than rebuilding them
  // from today's cash/revenue configuration. Only the delivered cost mapping
  // needs canonical validation here.
  const postingLines = lines.map(line => ({ ...line, line_total:posted?0:round2(Number(line.line_total) + Number(line.tax_amount || 0)),...(posted?{tax_amount:0}:{}) }));
  const itemLines = await saleItemPostings(client.entities, postingLines, { netTotal:posted?0:net, costTotal: cost,
    fallback: field => getRuleAccount(client, { revenue_account_id: 'sales_revenue', cogs_account_id: 'direct_material_cogs', inventory_account_id: 'finished_goods_inventory' }[field]),
  });
  if(posted)return postedFieldSaleCost(client.entities,sale,itemLines);
  const receivable = await getRuleAccount(client, 'customer_receivable');
  const taxPayable = Number(sale.tax_total) > 0 ? await getRuleAccount(client, 'tax_payable') : null;
  // Cash collected in the field is company money held by the Commercial, not yet
  // in a treasury account: it clears through the cash-in-transit account.
  const clearing = await getAccountByNumber(client, '1050');
  const payment = fieldSupplyPayment(sale);

  const plan = [
    {
      account_id: clearing.id, account_number: clearing.account_number, account_name: clearing.account_name,
      debit: payment.collected, credit: 0,
      description: sale.payment_type === 'cash'
        ? `Cash in transit — collected by ${sale.commercial_name}`
        : `Receivable — ${sale.customer_name}`,
      party_type: 'customer', party_id: sale.customer_id,
    },
    {
      account_id: receivable.id, account_number: receivable.account_number, account_name: receivable.account_name,
      debit: payment.due, credit: 0, description: `Receivable - ${sale.customer_name}`,
      party_type: 'customer', party_id: sale.customer_id,
    },
    ...itemLines,
  ];

  if (tax > 0) {
    plan.push({
      account_id: taxPayable.id, account_number: taxPayable.account_number, account_name: taxPayable.account_name,
      debit: 0, credit: tax, description: `Tax on ${sale.sale_number}`,
    });
  }


  return plan.filter(line => line.debit > 0 || line.credit > 0);
}

// The request route wraps each write in one serializable transaction. Stock,
// customer receivables, collected cash and this journal commit together.
async function recordSaleAccounting(svc, sale, lines, actor, automatic = false, verifiedPlan) {
  const plan = verifiedPlan ?? await buildSaleJournal(svc, sale, lines);
  if (sale.status === 'approved_posted') return { journal: { id: sale.journal_id, journal_number: sale.journal_number }, reused: true };
  const result = await postJournal(svc, {
    entryDate: sale.transaction_date,
    description: `Field sale ${sale.sale_number} - ${sale.customer_name} (${sale.commercial_name})`,
    sourceModule: 'field_sales', sourceDocumentType: 'FieldSale', sourceDocumentId: sale.id,
    userId: actor.id, lines: plan,
  });
  const now = new Date().toISOString(), unpaid = fieldSupplyPayment(sale).due;
  if (unpaid > 0 && !sale.receivable_recorded_at) {
    const customer = await svc.entities.Customer.get(sale.customer_id);
    if (!customer) throw new Error('The supplied customer no longer exists');
    await svc.entities.Customer.update(customer.id, { balance: round2((customer.balance || 0) + unpaid) });
  }
  await svc.entities.FieldSale.update(sale.id, {
    status: 'approved_posted', journal_id: result.journal.id, journal_number: result.journal.journal_number || '',
    posting_mode: automatic ? 'automatic' : 'reviewed', posted_by: actor.id, posted_at: now,
    approved_by: automatic ? '' : actor.name, approved_at: automatic ? '' : now,
    receivable_recorded_at: sale.receivable_recorded_at || now, posting_error: '',
  });
  await audit(svc, { action: automatic ? 'record_field_sale' : 'approve_field_sale', module: 'field_sales',
    entityType: 'FieldSale', entityId: sale.id, userId: actor.id,
    description: `${automatic ? 'Recorded on submission' : 'Approved and posted'} ${sale.sale_number} (${result.journal.journal_number}) - ${sale.total} XAF`,
  });
  return result;
}

export default async function (req) {
  try {
    let base44 = await createClientFromRequest(req);
    let user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    // The user-scoped client authenticates the caller; protected writes run with
    // the service role only after the role has been checked below.
    const svc = base44.asServiceRole;

    const body = await req.json().catch(() => ({}));
    const action = body.action;
    if (!action) return Response.json({ error: 'An action is required' }, { status: 400 });
    // The function client uses service entities after its existing fine-grained
    // role checks. Apply the GM's module selection before entering that code.
    const inActions = (actions) => actions.includes(action);
    const selectFeature=async(module,actorRole)=>{if(base44.auth.forFeature){base44=base44.auth.forFeature(module,actorRole,action);user=await base44.auth.me();}};
    if(CENTRAL_DEGUSTATION_ACTIONS.includes(action))return Response.json(await centralDegustationAction(base44,user,body));
    if(action==='outletExpiryWorkspace')return Response.json(await outletExpiryWorkspace(base44,user,body));
    if(action==='recordOutletExpiryReceipt')return Response.json(await recordOutletExpiryReceipt(base44,user,body));
    if(action==='outletReplacementWorkspace')return Response.json(await outletReplacementWorkspace(base44,user,body));
    if(action==='recordOutletReplacementDelivery')return Response.json(await recordOutletReplacementDelivery(base44,user,body));
    if(action==='reviewOutletReplacement')return Response.json(await reviewOutletReplacement(base44,user,body));
    if(action==='accountantStockRegister')return Response.json(await accountantStockRegister(base44,user,body));
    if(action==='promotionExchangeReport')return Response.json(await promotionExchangeReport(base44,user,body));
    if(CUSTOMER_COMMISSION_ACTIONS.includes(action))return Response.json(await customerCommissionAction(base44,user,body));
    // Report-only Supply Chain grants use sales_reports, without opening the
    // agent's operational Commercial module. The report handler checks both.
    if (EMPLOYEE_STOCK_ACTIONS.includes(action)) return Response.json(await employeeStockAction(base44,user,body));
    if (UNSOLD_RETURN_ACTIONS.includes(action)) return Response.json(await unsoldStockReturnAction(base44,user,body));
    if (action === 'approvalHistory') return Response.json(await approvalHistory(base44,user,body));
    if (action === 'commercialPerformance') return Response.json({...await commercialAction(base44,user,body),centralized_inventory:await centralInventoryMode(base44.asServiceRole.entities)||{enabled:false}});
    if (CUSTOMER_REGISTRATION_ACTIONS.includes(action)){await selectFeature('customers');return Response.json(await customerRegistrationAction(base44, user, body));}
    if (action === 'fieldStockInventory') return Response.json(await fieldInventoryAction(base44, user, body));
    if (['expiredReturnReviewQueue', 'verifyExpiredReturn', 'rejectExpiredReturn', 'commercialReturns', 'driverReturnsWorkspace', 'recordExpiredReturn', 'replaceExpiredReturn'].includes(action)){const review=['expiredReturnReviewQueue','verifyExpiredReturn','rejectExpiredReturn'].includes(action);await selectFeature(review?'quality':action==='driverReturnsWorkspace'?'distribution':'commercial',review?'admin':action==='driverReturnsWorkspace'?'driver':'commercial');return Response.json(await commercialReturnAction(base44, user, body));}
    if(SALE_REVERSAL_ACTIONS.includes(action)){await selectFeature(body.fieldSaleId?'commercial':'sales');return Response.json(await saleReversalAction(base44,user,body));}
    if(INVOICE_ACTIONS.includes(action)){const staff=await base44.auth.staff?.();const candidates=CASHIER_INVOICE_ACTIONS.includes(action)?['sales','accounting','cashier']:['sales'];await selectFeature(candidates.find(m=>staff?.full_access_modules?.includes(m))||candidates[0]);return Response.json(await invoiceAction(base44,user,body));}
    let module = ASSEMBLY_BUILD_ACTIONS.includes(action)?'manufacturing':action==='releaseYogurtLot' ? 'quality' : YOGURT_ACTIONS.includes(action) ? 'manufacturing' : WAREHOUSE_ADJUSTMENT_ACTIONS.includes(action) ? 'inventory_adjustments' : ASSET_ACTIONS.includes(action) || INVENTORY_AUDIT_ACTIONS.includes(action) ? 'accounting' : (INVOICE_ACTIONS.includes(action) || SALES_ORDER_ACTIONS.includes(action)) ? 'sales'
      : CUSTOMER_ACTIVITY_ACTIONS.includes(action) || CUSTOMER_DELIVERY_ACTIONS.includes(action) || inActions(['registerCustomer','fieldCustomers','verifyFieldCustomer','updateCustomerGps']) ? 'customers'
      : SUPPLIER_ACTIONS.includes(action) || inActions(['purchasesWorkspace','recordPurchasePayment','approvePurchasePayment','rejectPurchasePayment']) ? 'purchases'
      : DISTRIBUTION_ACTIONS.includes(action) || inActions(['driverReceiveLoad','driverSaveDeliveryPlan','loadDispatch','returnDispatchStock','dispatchReconciliation','approveDispatch','approveDispatchRequest','dispatchActivity','driverActivity','issueCustody','returnCustody']) ? 'distribution'
      : CASHIER_ACTIONS.includes(action) || action === 'submitHandover' ? 'cashier'
      : inActions(['startFermentation','saveProductionPlan','completeProduction','approveProductionOrder','rejectProductionOrder','issueProductionMaterials','productionPurchaseOptions','requestProductionPurchase','checkProductionMaterials','requestProductionAudit','productionAuditRequests','resolveProductionAudit']) ? 'manufacturing'
      : inActions(['batchCatalogue','batchTrace','reviewStockLot']) ? 'quality'
      : action === 'businessOverview' ? 'reports'
      : ['accountPosition', 'cashFlowReport'].includes(action) ? 'accounting'
      : inActions(['recordOutletRetailSale','submitOutletVisit','submitDeliveryShelfCheck','outletShelfOverview','outletReports','outletRoster','assignCustomerHotesse','assignHotesse','createAssignedOutlet','reviewOutletVisit']) ? 'outlets'
      : inActions(['commercialDepositCash','commercialCashiers','registerCustomer','fieldCustomers','commercialPerformance','verifyFieldCustomer','commercialDailySupplies','updateCustomerGps','commercialReturns','recordExpiredReturn','replaceExpiredReturn','saveSale','proposedJournal','approveSale','returnSale','rejectSale']) ? 'commercial'
      : null;
    if (!module && !['employeeDashboard','companySales'].includes(action)) throw new Error('Unknown function action.');
    if(approvalActionTargets[action]&&(await base44.auth.staff?.())?.full_access_modules?.includes('approvals'))module='approvals';
    if(module){
      const ownCommercial=['saveSale','commercialDepositCash','commercialCashiers','registerCustomer','updateCustomerGps','commercialDailySupplies','submitHandover'].includes(action);
      const ownOutlet=['recordOutletRetailSale','submitOutletVisit','submitDeliveryShelfCheck'].includes(action);
      await selectFeature(module,ownCommercial?'commercial':ownOutlet?'hotesse':['driverActivity','driverReceiveLoad','driverSaveDeliveryPlan'].includes(action)?'driver':'admin');
      base44.auth.assertModule?.(module);
    }
    if (ASSEMBLY_BUILD_ACTIONS.includes(action)) return Response.json(await assemblyBuildAction(base44,user,body));
    if (YOGURT_ACTIONS.includes(action)) return Response.json(await yogurtAction(base44,user,body));
    if (WAREHOUSE_ADJUSTMENT_ACTIONS.includes(action)) return Response.json(await warehouseAdjustmentAction(base44,user,body));
    if (ASSET_ACTIONS.includes(action)) return Response.json(await fixedAssetAction(base44,user,body));
    if (INVENTORY_AUDIT_ACTIONS.includes(action)) return Response.json(await inventoryAuditAction(base44,user,body));
    if (SALES_ORDER_ACTIONS.includes(action)) return Response.json(await salesOrderAction(base44,user,body));
    if (CUSTOMER_ACTIVITY_ACTIONS.includes(action)) return Response.json(await customerActivityAction(base44,user,body));
    if (CUSTOMER_DELIVERY_ACTIONS.includes(action)) return Response.json(await customerDeliveryAction(base44,user,body));
    if (SUPPLIER_ACTIONS.includes(action)) return Response.json(await supplierAction(base44, user, body));
    if (action === 'purchasesWorkspace') return Response.json(await purchaseWorkspace(base44,user,body));
    if (['approvePurchasePayment','rejectPurchasePayment'].includes(action)) return Response.json(await purchasePaymentDecision(base44,user,body));
    if (DISTRIBUTION_ACTIONS.includes(action)) return Response.json(await distributionControlAction(base44,user,body));
    if (CASHIER_ACTIONS.includes(action)) return Response.json(await cashierAction(base44, user, body));
    if (['productionPurchaseOptions','requestProductionPurchase'].includes(action)) return Response.json(await productionPurchaseAction(base44,user,body));
    if (['startFermentation','saveProductionPlan', 'completeProduction','approveProductionOrder','rejectProductionOrder','issueProductionMaterials','checkProductionMaterials','requestProductionAudit','productionAuditRequests','resolveProductionAudit'].includes(action)) return Response.json(await productionAction(base44, user, body));
    if (['batchCatalogue', 'batchTrace'].includes(action)) return Response.json(await batchTraceAction(base44, user, body));
    if (action === 'reviewStockLot') return Response.json(await reviewStockLot(base44, user, body));
    if (action === 'businessOverview') return Response.json(await businessOverview(base44,user,body));
    if (action === 'accountPosition') return Response.json(await accountPosition(base44, user, body));
    if (action === 'cashFlowReport') return Response.json(await cashFlowReport(base44, user, body));
    if (action === 'companySales'){const staff=await base44.auth.staff?.();await selectFeature(staff?.full_access_modules?.includes('sales_reports')?'sales_reports':staff?.full_access_modules?.includes('sales')?'sales':'reports');return Response.json(await companySalesAction(base44, user, body));}


    if (['loadDispatch', 'returnDispatchStock', 'dispatchReconciliation', 'approveDispatch', 'approveDispatchRequest'].includes(action)) {
      return Response.json(await dispatchAction(base44, user, body));
    }

    if (['recordOutletRetailSale','submitOutletVisit', 'submitDeliveryShelfCheck', 'outletShelfOverview', 'outletReports', 'outletRoster', 'assignCustomerHotesse','assignHotesse', 'createAssignedOutlet', 'reviewOutletVisit'].includes(action)) {
      return Response.json(await outletAction(base44, user, body));
    }

    if (['commercialDepositCash', 'commercialCashiers', 'registerCustomer', 'fieldCustomers', 'commercialPerformance', 'verifyFieldCustomer', 'commercialDailySupplies', 'updateCustomerGps'].includes(action)) {
      return Response.json(await commercialAction(base44, user, body));
    }

    if (['driverReceiveLoad', 'driverSaveDeliveryPlan'].includes(action)) return Response.json(await driverDeliveryAction(base44,user,body));

    if (['employeeDashboard', 'driverActivity', 'dispatchActivity'].includes(action)) {
      const result=await employeeWorkspaceAction(base44,user,body);
      return Response.json(action==='employeeDashboard'?{...result,centralized_inventory:await centralInventoryMode(base44.asServiceRole.entities)||{enabled:false}}:result);
    }

    // ---------------------------------------------------------------- custody

    if (['issueCustody','returnCustody'].includes(action)) throw new Error('Distribution now manages only finished products through paired vehicle runs. Use Distribution stock control to issue goods, receive vehicle returns or recover legacy custody.');

    // ------------------------------------------------------------- field sales

    if (action === 'saveSale') {
      if(await centralInventoryMode(svc.entities))throw Error('Record this sale from your profile using centralized company stock.');
      const { employee, role } = await commercialActor(base44, user, body.commercialId, 'recording a field sale');
      if (!employee) throw new Error('Your login is not linked to a staff record — ask an administrator to link it');
      if (employee.status && employee.status !== 'active') throw new Error('An active linked commercial account is required');

      const submit = !!body.submit;
      if (!body.saleId && (typeof body.idempotencyKey !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(body.idempotencyKey))) throw new Error('A valid supply request reference is required. Reopen the sale form.');
      const transactionDate = body.transactionDate || today();
      const replacements = normalizeSaleReplacements(body.stockReplacements, transactionDate);
      const exchangeOnly = Array.isArray(body.lines) && body.lines.length === 0 && replacements.length > 0;
      if (exchangeOnly && Number(body.amountCollected || 0) !== 0) throw new Error('An exchange cannot collect cash. Add sold products to record a payment.');
      if (!exchangeOnly && submit && !['cash', 'credit'].includes(body.paymentType)) throw new Error('Choose whether cash was collected or this supply is on credit');
      if (!exchangeOnly && body.paymentType != null && body.paymentType !== '' && !['cash', 'credit'].includes(body.paymentType)) throw new Error('Choose cash or credit for this supply');
      const paymentType = exchangeOnly ? 'exchange' : ['cash', 'credit'].includes(body.paymentType) ? body.paymentType : null;
      periodDates(transactionDate, transactionDate);
      if (submit && transactionDate > today()) throw new Error('A supply cannot be recorded in the future');
      if (!body.customerId) throw new Error('Select the customer being supplied');

      const customer = await svc.entities.Customer.get(body.customerId);
      if (!customer || customer.is_active === false) throw new Error('Choose an active customer');
      const location = body.locationId ? await svc.entities.CustomerLocation.get(body.locationId) : null;
      if (body.locationId && (!location || location.customer_id !== customer.id || location.is_active === false)) throw new Error('Choose an active outlet belonging to this customer');
      if (submit && !location) {
        const outlets = await readRecords(svc.entities.CustomerLocation, { customer_id: customer.id, is_active: { $ne: false } });
        if (outlets.some(row => Array.isArray(row.assigned_hotesse_ids) && row.assigned_hotesse_ids.length)) throw new Error('Select the exact point of sale receiving these goods so its Hotesse can see the delivery and batches.');
      }

      let sale = body.saleId ? await svc.entities.FieldSale.get(body.saleId) : null;
      if (body.saleId && !sale) throw new Error('Sale not found');
      if (sale && sale.commercial_id !== employee.id) throw new Error('This sale belongs to another Commercial');
      if (!sale && body.idempotencyKey) sale = (await readRecords(svc.entities.FieldSale, { commercial_id: employee.id, idempotency_key: body.idempotencyKey }))[0] || null;
      if (sale && (sale.stock_moved_at || !['draft', 'returned'].includes(sale.status))) {
        if (body.idempotencyKey && sale.idempotency_key === body.idempotencyKey) {
          const savedLines = await readRecords(svc.entities.FieldSaleLine, { field_sale_id: sale.id });
          if (sale.request_fingerprint) {
            if (sale.request_fingerprint !== supplyRequestFingerprint(body, sale, savedLines)) throw new Error('This supply reference was already used with different details. Open the recorded sale before continuing.');
          }
          if(sale.supply_kind!=='exchange'&&sale.stock_moved_at)await buildSaleJournal(svc,sale,savedLines);
          return Response.json({ sale, reused: true });
        }
        throw new Error('A submitted or stock-moved supply is locked. Contact an administrator for corrections.');
      }
      const run = await currentSupplyRun(svc, employee.id, body.dispatchId, transactionDate, submit);

      const inputLines = Array.isArray(body.lines) ? body.lines : [];
      if (!Array.isArray(body.lines) || !inputLines.length && !exchangeOnly || inputLines.length > 50 || inputLines.some(l => !l || typeof l.product_id !== 'string' || typeof l.quantity === 'boolean' || !Number.isFinite(Number(l.quantity)) || round3(l.quantity) <= 0) || new Set(inputLines.map(l => l.product_id)).size !== inputLines.length) throw new Error('Add valid positive quantities for distinct products');
      const replacementError=validateReplacementDeclaration(body.replacementsDeclared,replacements,submit&&body.replacementsDeclared!==undefined);
      if(replacementError)throw Error(replacementError);
      if (replacements.length && transactionDate > today()) throw Error('Stock replacements cannot be recorded in the future');
      const combinedLines = combinedSupplyQuantities(inputLines, replacements);
      if (combinedLines.length > 50) throw Error('Choose at most 50 distinct products for the supply and replacements');
      const products = await loadProducts(svc, combinedLines.map(l => l.product_id));
      for (const row of replacements) {
        const product = products[row.product_id];
        if (!finishedProduct(product) || product.is_active === false) throw Error('Choose an active finished product for each replacement');
      }

      const lines = [];
      let subtotal = 0;
      let discountTotal = 0;
      let taxTotal = 0;

      for (const l of inputLines) {
        const product = products[l.product_id];
        if (!product) throw new Error('A selected product no longer exists');
        if (!finishedProduct(product)) throw new Error('Field sales accept only finished products and assemblies');
        if (product.is_active === false) throw new Error(`${product.name} is not ready for sale`);
        const qty = round3(l.quantity);
        if (typeof l.unit_price === 'boolean' || (l.unit_price != null && l.unit_price !== '' && !Number.isFinite(Number(l.unit_price)))) throw new Error('Enter a valid selling price');
        const listPrice = round2(product.selling_price);
        const unitPrice = l.unit_price === '' || l.unit_price == null ? listPrice : round2(l.unit_price);
        if (unitPrice <= 0) throw new Error(`${product.name} has no authorized selling price — set one on the item first`);
        if (unitPrice < listPrice && role !== 'admin') {
          throw new Error(`${product.name} sells at ${listPrice} XAF — selling below the authorized price needs an authorized discount`);
        }
        const discount = round2(Math.max(0, listPrice - unitPrice) * qty);
        const amounts=inclusiveSaleLine(qty,unitPrice,STANDARD_VAT_RATE);
        const lineTotal=amounts.net,taxAmount=amounts.tax;
        subtotal = round2(subtotal + lineTotal);
        discountTotal = round2(discountTotal + discount);
        taxTotal = round2(taxTotal + taxAmount);
        lines.push({ product, qty, unitPrice, listPrice, discount, taxRate: STANDARD_VAT_RATE, taxAmount, lineTotal });
      }

      const total = round2(subtotal + taxTotal);

      if (paymentType === 'credit') {
        if (customer.credit_status === 'blocked') throw new Error(`${customer.business_name} is blocked for credit sales`);
        const limit = round2(customer.credit_limit || 0);
        const overLimit = limit > 0 && round2((customer.balance || 0) + total) > limit;
        if (overLimit && !(role === 'admin' && String(body.creditOverrideReason || '').trim())) {
          throw new Error(`This sale takes ${customer.business_name} over the credit limit of ${limit} XAF — an authorized override with a reason is required`);
        }
      }

      if (typeof body.amountCollected === 'boolean' || (body.amountCollected != null && body.amountCollected !== '' && !Number.isFinite(Number(body.amountCollected)))) throw new Error('Enter a valid cash amount');
      if (submit && paymentType === 'cash' && (body.amountCollected === '' || body.amountCollected == null)) throw new Error('Enter the exact cash collected; choose credit when no cash was collected');
      if (paymentType === 'credit' && Number(body.amountCollected || 0) !== 0) throw new Error('A credit supply cannot declare cash collected; choose cash and enter the amount collected');
      const cashPortion = paymentType === 'cash'
        ? round2(body.amountCollected === '' || body.amountCollected == null ? 0 : body.amountCollected)
        : 0;
      if (!Number.isFinite(cashPortion) || cashPortion < 0) throw new Error('Enter a valid cash amount');
      if (submit && paymentType === 'cash' && cashPortion <= 0) throw new Error('Choose credit when no cash was collected');
      if (cashPortion > total) throw new Error('The amount collected cannot exceed the sale total');
      const amountDue = round2(total - cashPortion);
      const collectionDate = cashPortion > 0 ? (body.collectionDate || transactionDate) : '';
      if (collectionDate) {
        periodDates(collectionDate, collectionDate);
        if (collectionDate < transactionDate || collectionDate > today()) throw new Error('Cash collection must be dated between the supply date and today');
      }
      if (paymentType === 'cash' && amountDue > 0) {
        if (customer.credit_status === 'blocked') throw new Error('This customer is blocked for an unpaid supply balance');
        const limit = round2(customer.credit_limit || 0);
        if (limit > 0 && round2((customer.balance || 0) + amountDue) > limit && !(role === 'admin' && String(body.creditOverrideReason || '').trim())) throw new Error('The unpaid balance exceeds this customer\'s credit limit');
      }

      let receiptUris = Array.isArray(body.receiptFileUris) ? body.receiptFileUris : [];
      if (receiptUris.length > 8 || receiptUris.some(uri => typeof uri !== 'string' || !uri.startsWith('private/') || uri.length > 2000)) throw new Error('Attach valid private receipt photos');
      const receiptReference = String(body.receiptReference || '').trim();
      const originalPhotoOwner = receiptUris.length && sameSaleSlipPhotos(sale?.receipt_file_uris, receiptUris) ? sale.recorded_by : null;
      const retainedLegacyPhotos = originalPhotoOwner && !sale.sale_slip_policy;
      if (submit) {
        if (!receiptUris.length) throw new Error('A readable photograph of the supply receipt is required to record the sale');
        if (exchangeOnly) {
          if (!receiptReference) throw new Error('The receipt reference is required to record the sale');
          receiptUris = await base44.validateReceiptPhotos(receiptUris, employee.id);
        } else saleSlipPhotos(receiptUris);
        await assertRunSupplyStock(svc, run, combinedLines, transactionDate);
        const recorded = receiptReference ? await readRecords(svc.entities.FieldSale, { commercial_id: employee.id, customer_id: customer.id, transaction_date: transactionDate }) : [];
        if (recorded.some(row => row.id !== sale?.id && (row.stock_moved_at || !['draft','returned','cancelled'].includes(row.status))
          && String(row.receipt_reference || '').trim().toLocaleLowerCase() === receiptReference.toLocaleLowerCase())) {
          throw new Error('This customer receipt is already recorded for this day. Open the existing sale instead of submitting it again.');
        }
      }

      const terms = body.paymentTermsDays === '' || body.paymentTermsDays == null ? Number(customer.payment_terms_days) || 0 : Number(body.paymentTermsDays);
      if (!Number.isSafeInteger(terms) || terms < 0 || terms > 3650) throw new Error('Choose valid whole-number payment terms between 0 and 3650 days');
      const payload = {
        ...run,
        commercial_id: employee.id,
        commercial_name: employee.full_name,
        recorded_by: !submit && originalPhotoOwner ? originalPhotoOwner : user.id,
        customer_id: customer.id,
        customer_name: customer.business_name || '',
        location_id: location?.id || '',
        location_name: location?.name || '',
        transaction_date: transactionDate,
        payment_type: paymentType,
        supply_kind: exchangeOnly ? 'exchange' : replacements.length ? 'sale_exchange' : 'sale',
        price_includes_vat:true,
        subtotal,
        discount_total: discountTotal,
        tax_total: taxTotal,
        total,
        amount_collected: cashPortion,
        collection_date: collectionDate,
        amount_due: amountDue,
        payment_terms_days: terms,
        due_date: amountDue > 0 ? addDays(transactionDate, terms) : '',
        receipt_reference: receiptReference,
        receipt_file_uris: receiptUris,
        ...((!exchangeOnly || !submit) && !retainedLegacyPhotos && {sale_slip_policy:SALE_SLIP_POLICY}),
        stock_replacements: replacements,
        stock_replacements_declared: body.replacementsDeclared??replacements.length>0,
        notes: body.notes || '',
        status: submit ? 'submitted' : 'draft',
        submitted_at: submit ? new Date().toISOString() : '',
        credit_override_by: paymentType === 'credit' && body.creditOverrideReason ? (employee.full_name || user.full_name) : '',
        credit_override_reason: body.creditOverrideReason || '',
      };
      payload.request_fingerprint = supplyRequestFingerprint(body, payload, lines.map(line => ({ product_id: line.product.id, unit_price: line.unitPrice })));

      const isNew = !sale;
      if (isNew) {
        payload.sale_number = await nextSequence(svc, 'next_field_sale_number', 'FS', 6);
        payload.idempotency_key = body.idempotencyKey || '';
        // Allocate a real source ID without trusting the incoming proof as a stored legacy attachment.
        sale = await svc.entities.FieldSale.create(submit && !exchangeOnly ? {...payload,receipt_file_uris:[]} : payload);
      }
      if (submit && !exchangeOnly) {
        payload.receipt_file_uris = await base44.claimSaleSlipPhotos(receiptUris, {sourceType:'FieldSale',sourceId:sale.id,employeeId:employee.id,
          ...(originalPhotoOwner && {originalOwnerId:originalPhotoOwner})});
        payload.sale_slip_policy = SALE_SLIP_POLICY;
        if (isNew) await svc.entities.FieldSale.update(sale.id, {receipt_file_uris:payload.receipt_file_uris,sale_slip_policy:SALE_SLIP_POLICY});
      }
      if (!isNew) {
        await svc.entities.FieldSale.update(sale.id, payload);
        await svc.entities.FieldSaleLine.deleteMany({ field_sale_id: sale.id });
      }

      await svc.entities.FieldSaleLine.bulkCreate(lines.map((l) => ({
        field_sale_id: sale.id,
        product_id: l.product.id,
        product_name: l.product.name,
        unit: stockUnit(l.product),
        quantity: l.qty,
        unit_price: l.unitPrice,
        price_includes_vat:true,
        list_price: l.listPrice,
        discount: l.discount,
        tax_rate: l.taxRate,
        tax_amount: l.taxAmount,
        line_total: l.lineTotal,
        unit_cost: 0,
        line_cost: 0,
      })));

      if (receiptReference) {
        const same = await svc.entities.FieldSale.filter({ receipt_reference: receiptReference });
        const others = same.filter((s) => s.id !== sale.id);
        if (others.length) {
          await svc.entities.FieldSale.update(sale.id, {
            duplicate_flag: true,
            duplicate_note: `Receipt reference ${receiptReference} is also used by ${others.map((o) => o.sale_number).join(', ')}`,
          });
        }
      }

      if (submit) {
        const fresh = await svc.entities.FieldSale.get(sale.id);

        if (!fresh.stock_moved_at) {
          const token = crypto.randomUUID();
          const claimed = await claimField(svc, 'FieldSale', sale.id, 'stock_moved_at', token);
          if (!claimed) throw new Error('This delivery is already being processed — refresh before submitting again');

          try {
            const costByProduct = {};
            let cost = 0;

            for (const l of lines) {
              const res = await stockIssue(svc, {
                productId: l.product.id, productName: l.product.name,
                warehouseId: run.stock_warehouse_id,
                quantity: l.qty, movementType: 'field_delivery', documentType: 'FieldSale', documentId: sale.id, dispatchId: run.dispatch_id,
                movementDate: transactionDate, reason: `Delivered to ${customer.business_name}`, saleableOnly: true,
              });
              cost = round2(cost + res.totalValue);
              const layer = res.layers[0] || {};
              costByProduct[l.product.id] = {
                unit_cost: l.qty > 0 ? round2(res.totalValue / l.qty) : 0,
                line_cost: res.totalValue,
                lot_number: layer.lotNumber || '',
                expiry_date: layer.expiryDate || '',
              };
            }

            const savedLines = await svc.entities.FieldSaleLine.filter({ field_sale_id: sale.id });
            const updates = savedLines
              .map((sl) => {
                const c = costByProduct[sl.product_id];
                return c ? { id: sl.id, unit_cost: c.unit_cost, line_cost: c.line_cost, lot_number: c.lot_number, expiry_date: c.expiry_date || undefined } : null;
              })
              .filter(Boolean);
            for (const { id: lineId, ...values } of updates) await svc.entities.FieldSaleLine.update(lineId, values);

            await svc.entities.FieldSale.update(sale.id, {
              stock_moved_at: new Date().toISOString(),
              custodian_warehouse_id: run.stock_warehouse_id,
              pending_warehouse_id: '',
              inventory_effect: 'issued',
              cost_of_goods: cost,
            });
          } catch (e) {
            await svc.entities.FieldSale.update(sale.id, { stock_moved_at: '' });
            throw e;
          }
        }

        if (paymentType === 'cash' && cashPortion > 0) {
          const existing = await svc.entities.CashCollection.filter({ field_sale_id: sale.id });
          if (!existing.length) {
            const collectionNumber = await nextSequence(svc, 'next_collection_number', 'COL', 6);
            await svc.entities.CashCollection.create({
              collection_number: collectionNumber,
              field_sale_id: sale.id,
              sale_number: sale.sale_number,
              customer_id: customer.id,
              customer_name: customer.business_name || '',
              commercial_id: employee.id,
              commercial_name: employee.full_name,
              payment_type: 'cash',
              amount_due: total,
              amount_collected: cashPortion,
              collection_date: payload.collection_date || transactionDate,
              method: 'cash',
              reference: receiptReference || sale.sale_number,
              status: 'held_by_commercial',
              handed_over_amount: 0,
              received_amount: 0,
              outstanding_amount: cashPortion,
            });
          }
        }

        await audit(svc, {
          action: 'submit_field_sale', module: 'field_sales', entityType: 'FieldSale', entityId: sale.id,
          userId: user.id,
          description: `Submitted ${sale.sale_number} — ${customer.business_name}, ${total} XAF (${paymentType})`,
        });
        const recorded = await svc.entities.FieldSale.get(sale.id);
        const recordedLines = await svc.entities.FieldSaleLine.filter({ field_sale_id: sale.id });
        if (!exchangeOnly) await recordSaleAccounting(svc, recorded, recordedLines, { id: user.id, name: employee.full_name || user.full_name }, true);
        await postSaleReplacements(svc, user, recorded, replacements);
        if (exchangeOnly) await svc.entities.FieldSale.update(sale.id, {status:'approved_posted',exchange_completed_at:new Date().toISOString(),journal_id:'',inventory_effect:'exchange'});
      }

      return Response.json({ sale: await svc.entities.FieldSale.get(sale.id) });
    }

    if (action === 'proposedJournal') {
      const { employee, role } = await requireStaff(base44, user, ['admin', 'commercial'], 'previewing a proposed journal');
      const sale = await svc.entities.FieldSale.get(body.saleId);
      if (!sale) throw new Error('Sale not found');
      if (role !== 'admin' && sale.commercial_id !== employee?.id) throw new Error('This sale belongs to another Commercial');
      const lines = await svc.entities.FieldSaleLine.filter({ field_sale_id: sale.id });
      if (sale.supply_kind === 'exchange') {
        const records = await readRecords(svc.entities.SpoilageRecord, {source_sale_id:sale.id,status:'replaced'});
        const replacementLines = [];
        for (const record of records) {
          if (!record.journal_id) continue;
          const journal = await svc.entities.JournalEntry.get(record.journal_id);
          if (journal?.status !== 'posted' || journal.source_document_type !== 'SpoilageRecord' || journal.source_document_id !== record.id) throw Error('The replacement accounting needs reconciliation.');
          replacementLines.push(...await readRecords(svc.entities.JournalLine, {journal_id:journal.id}));
        }
        return Response.json({lines:replacementLines,posts:sale.status==='approved_posted'});
      }
      const plan = await buildSaleJournal(svc, sale, lines);
      return Response.json({ lines: plan, posts: sale.status === 'approved_posted' });
    }

    if (action === 'approveSale') {
      const { employee } = await requireStaff(base44, user, ['admin'], 'approving a field sale');
      const sale = await svc.entities.FieldSale.get(body.saleId);
      if (!sale) throw new Error('Sale not found');
      if (employee?.id && employee.id === sale.commercial_id) {
        throw new Error('You cannot approve a sale you submitted — a different approver is required');
      }
      if (sale.status === 'approved_posted') {
        if(sale.supply_kind!=='exchange')await buildSaleJournal(svc,sale,await readRecords(svc.entities.FieldSaleLine,{field_sale_id:sale.id}));
        return Response.json({ sale, alreadyPosted: true, journalId: sale.journal_id });
      }
      if (!['submitted', 'under_review', 'posting_failed'].includes(sale.status)) {
        throw new Error(`A sale that is ${sale.status} cannot be approved`);
      }
      if (!sale.stock_moved_at) throw new Error('The delivered stock has not been recorded yet — resubmit the sale first');

      const lines = await svc.entities.FieldSaleLine.filter({ field_sale_id: sale.id });
      if (!lines.length) throw new Error('This sale has no lines');

      const plan = await buildSaleJournal(svc, sale, lines);
      if (sale.supply_kind !== 'exchange') {
        const photos = saleSlipPhotos(body.receiptFileUris ?? sale.receipt_file_uris);
        const retained = sameSaleSlipPhotos(photos, sale.receipt_file_uris);
        const verified = await base44.claimSaleSlipPhotos(photos, {sourceType:'FieldSale',sourceId:sale.id,employeeId:sale.commercial_id,
          ...(retained && sale.recorded_by && {originalOwnerId:sale.recorded_by})});
        await svc.entities.FieldSale.update(sale.id, {receipt_file_uris:verified,sale_slip_policy:SALE_SLIP_POLICY});
      }
      const { journal } = await recordSaleAccounting(svc, sale, lines, { id: user.id, name: employee?.full_name || user.full_name }, false, plan);

      return Response.json({
        sale: await svc.entities.FieldSale.get(sale.id),
        journalId: journal.id,
        journalNumber: journal.journal_number,
      });
    }

    if (action === 'returnSale' || action === 'rejectSale') {
      const { employee } = await requireStaff(base44, user, ['admin'], 'reviewing a field sale');
      const sale = await svc.entities.FieldSale.get(body.saleId);
      if (!sale) throw new Error('Sale not found');
      if (sale.status === 'approved_posted') throw new Error('A posted sale cannot be returned or rejected — reverse it instead');
      const reason = String(body.reason || '').trim();
      if (!reason) throw new Error('A reason is required');

      const status = action === 'returnSale' ? 'returned' : 'rejected';
      await svc.entities.FieldSale.update(sale.id, {
        status,
        decided_by: employee?.full_name || user.full_name,
        decided_at: new Date().toISOString(),
        decision_reason: reason,
      });

      await audit(svc, {
        action: status === 'returned' ? 'return_field_sale' : 'reject_field_sale',
        module: 'field_sales', entityType: 'FieldSale', entityId: sale.id,
        userId: user.id, reason,
        description: `${status === 'returned' ? 'Returned for correction' : 'Rejected'} ${sale.sale_number}`,
      });

      return Response.json({
        status,
        stockNote: 'Delivered goods stay in the awaiting-approval area. They are not put back into the Commercial’s physical stock — record a documented return or an authorized exception instead.',
      });
    }

    // ------------------------------------------------------------ cash handovers

    if (action === 'submitHandover') {
      const { employee } = await commercialActor(base44, user, body.commercialId, 'submit a cash handover');
      if (!employee) throw new Error('Your login is not linked to a staff record');

      const collectionIds = (Array.isArray(body.collectionIds) ? body.collectionIds : []).filter(Boolean);
      if (!collectionIds.length) throw new Error('Select the collections being handed over');
      if (!body.cashierId) throw new Error('Select the cashier receiving the money');

      const collections = await svc.entities.CashCollection.filter({ id: { $in: collectionIds } });
      if (collections.length !== collectionIds.length) throw new Error('One of the selected collections no longer exists');

      const foreign = collections.find((c) => c.commercial_id !== employee.id);
      if (foreign) throw new Error('You can only hand over your own collections');
      const blocked = collections.find((c) => c.status === 'received' || c.status === 'cancelled' || c.handover_id);
      if (blocked) throw new Error(`Collection ${blocked.collection_number} is already settled or already inside an open handover`);

      const expected = round2(collections.reduce((s, c) => s + round2((c.amount_collected || 0) - (c.received_amount || 0)), 0));
      const offered = round2(body.offeredAmount === '' || body.offeredAmount == null ? expected : body.offeredAmount);
      if (offered <= 0) throw new Error('The amount offered for handover must be greater than zero');

      const handoverNumber = await nextSequence(svc, 'next_handover_number', 'HOV', 6);
      const handover = await svc.entities.CashHandover.create({
        handover_number: handoverNumber,
        commercial_id: employee.id,
        commercial_name: employee.full_name,
        cashier_id: body.cashierId,
        cashier_name: body.cashierName || '',
        handover_date: body.date || today(),
        expected_amount: expected,
        offered_amount: offered,
        received_amount: 0,
        variance: round2(offered - expected),
        variance_reason: '',
        status: 'submitted',
        submitted_at: new Date().toISOString(),
        notes: body.notes || '',
        idempotency_key: body.idempotencyKey || '',
      });

      await svc.entities.CashHandoverAllocation.bulkCreate(collections.map((c) => ({
        handover_id: handover.id,
        handover_number: handoverNumber,
        collection_id: c.id,
        collection_number: c.collection_number,
        sale_number: c.sale_number || '',
        customer_name: c.customer_name || '',
        amount_allocated: round2((c.amount_collected || 0) - (c.received_amount || 0)),
        allocation_date: body.date || today(),
      })));

      await svc.entities.CashCollection.bulkUpdate(collections.map((c) => ({
        id: c.id,
        status: 'handover_submitted',
        handover_id: handover.id,
        handover_number: handoverNumber,
        handed_over_amount: round2((c.amount_collected || 0) - (c.received_amount || 0)),
      })));

      await audit(svc, {
        action: 'submit_handover', module: 'cashier', entityType: 'CashHandover', entityId: handover.id,
        userId: user.id,
        description: `${employee.full_name} handed over ${offered} XAF to ${body.cashierName || 'the cashier'} (${handoverNumber})`,
      });

      return Response.json({ handoverId: handover.id, handoverNumber, expected, offered });
    }

    return Response.json({ error: `Unknown action "${action}"` }, { status: 400 });
  } catch (error) {
    if (isTransactionConflict(error)) throw error;
    return Response.json({ error: error.message }, { status: error.status || 400 });
  }
}
