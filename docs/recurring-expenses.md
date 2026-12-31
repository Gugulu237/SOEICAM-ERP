# Monthly recurring expenses

For monthly rent or internet service, open **Accounting → Recurring expenses → New recurring expense** and choose **House rent** or **Internet bill**. Check the selected expense account, payee and payable account, enter the amount, and review the first due date. If a schedule already exists, use **Edit** to change it. The House rent preset selects **Automatically accrue the monthly expense**. Check that the first service month is the first month still to be recognized.

In Accounting → Recurring expenses, choose **New recurring expense**. Select an existing expense account or create one, then choose the monthly XAF amount, supplier or landlord, explicit payable counterpart, due day and first month. The payee and payable-management links open the existing setup pages. A top administrator must authorize these settings. Use separate posting accounts when different recurring obligations need different amounts or suppliers. Existing Chart of Accounts settings remain available too. Payroll's salary-expense account is managed through Payroll and cannot create a duplicate monthly supplier charge.

Open **Recurring expenses** from Accounting, Expenses or Payables. Each enabled month appears once, including missed months. When the GM authorizes automatic accrual, the running ERP checks every five minutes. It records the first charge on the selected expense date and subsequent charges on the first of each service month, with the landlord or supplier as the payee. After downtime it catches up in the original open periods. Closed periods require review. Existing monthly bills and prepaid coverage are respected. Cash changes when a payment is recorded. **Accrue due charges / pay later** previews a bounded selection of up to 60 due charges, then requires confirmation before the checked transaction recognizes them together. Unrecognized amounts and accrued unpaid bills remain separate; account/payee summaries show the actual unpaid obligations for rent, internet and other configured expenses.

| User action | Accounting result |
| --- | --- |
| Automatically accrue the monthly expense | Debit expense and credit the named payee’s payable in the service month. The bill stays open until settlement. |
| Accrue / pay later | Debit the expense and credit supplier payables. One bill remains unpaid. |
| Pay now | Record the same expense and bill, then debit supplier payables and credit the selected treasury account. A partial payment leaves the remainder payable. |
| Pay an accrued bill later | Clear the bill balance and treasury amount; do not record the expense again. |

For a new schedule, enter the first service month or the actual first service date, including an earlier month. For example, October rent entered in December is charged to October when accrued. Later monthly charges use the first day of the service month. A December payment clears the payable in December. Accrual and payment each require an open period for their own date. The monthly due day is capped at the last day of the month. Existing opening balances and previously posted rent bills can be settled through Payables. Only enter previously unrecorded months on the new schedule.

The profit-and-loss statement uses posted journals. It shows a warning and unposted total when recurring charges in the selected period still await review. Those amounts are not deducted until the user pays or accrues them. Report exports retain the unposted total. To finalize a month, review its pending charges first.

Rate changes and pauses apply from next month or later. Historical rates, recorded bills and existing debts remain intact. Settings changes retain before/after audit evidence. Pausing a schedule does not forgive a payable. An already accrued bill can still be paid if its expense account is later inactive.

Top administrators may configure, accrue and pay directly. Cashiers may review recurring charges and use the existing Payables / supplier payment request flow for accrued bills, with General Manager approval before cash release. Management report readers receive only aggregate unposted totals. Raw entity writes cannot forge recurring schedules, bills or payment evidence.

Bills have deterministic account/month IDs. The checked transaction creates the expense journal, payable, optional approved payment, cash journal, allocation and audit marker together. A lost-response retry does not duplicate them; a failure rolls back the whole transaction. Payment verifies the original bill journal and settles its original payable account even if the posting rule has since changed.

For rent already paid through a manual cash or bank journal, accrue the service months and choose **Match a recorded rent payment**. Select the unpaid months for the same landlord, enter the original journal number, and identify any transfer fee. Review the landlord, months and total before confirming. The original cash date and amount remain in treasury history. The matching journal clears the landlord’s payable and moves the fee to its expense account.

## Prepaid insurance

Open **Accounting → Recurring expenses → Record prepaid expense**. Enter the total actually paid, insurance expense account, insurer, treasury account, payment date and reference. Select the first covered month and number of months. Review the installment amounts before confirming. Use this form for an upfront payment that has yet to be recorded in the ERP. A payment already in the ledger needs reconciliation before creating another cash transaction.

On the payment date, the ERP records the premium in **Prepaid Expenses**, creates the supplier bill and settles it in full from the selected treasury account. Under the approved schedule, the monthly process debits insurance expense and credits Prepaid Expenses at each covered month-end. A due month can also be recognized from the prepaid register. Closed periods require review. The register shows the remaining asset and links to the payment and monthly recognition journals.

For an 85,000 FCFA premium covering 12 months, the first four months are 7,084 FCFA each and the other eight months are 7,083 FCFA each. The payments register shows one payment, the installments total 85,000 FCFA on the income statement, and the prepaid balance reaches zero after month twelve.

## Monthly payroll and employee advances

Open **Payroll** for salaries. Generate the run for the month worked from employees’ base salaries, review payslips and approve the accrual. If wages were entered manually for that month, the review shows their amount and journal references so the GM can reconcile them before approval. Gross earnings go to salary expense in the service month. Unpaid net wages go to **Accrued Expenses → Accrued Salaries**. Tax and other authorized withholdings go to their respective accounts. The cashier settles the salary payable on the actual payment date.

For money issued before wages are earned, authorize a salary advance or employee overdraft for the named worker. The cashier records the actual disbursement and receipt reference. The amount goes to **Employee Receivables & Advances**. When reviewing a later payslip, specify how much of that employee’s outstanding advance to recover. Approval credits the receivable and leaves the net wages still due under Accrued Salaries. Any unrecovered amount carries forward on the same employee.

Asset depreciation remains in Fixed Assets.

No schema migration, live opening balance or live payment is created by deploying these changes. Validation uses isolated fixtures, real PostgreSQL-compatible entity storage, transaction rollback tests and form callback tests. A signed-in browser review remains separate from automated verification.

# Packaging physical counts

The simple count workflow accepts packaging quantity without a supplier batch number or an expiry date. Packaging is determined from the saved product classification, including packaging stored as a raw-material item. The server creates an internal `COUNT-` reference for a new stock layer; it is not a manufactured supplier batch or expiry date. Detailed count tools allow an optional packaging lot reference and omit the expiry input.

Carrying cost, stock snapshots, group/warehouse scope, administrator authority, quality holds, journal balance and retry protection still apply. Existing stock layers retain their history and recorded metadata. Perishable products retain their batch and quality-release expiry controls. Changes to an ambiguous multi-layer count still require quantities that match the item's physical total, preserving the individual carrying values.
