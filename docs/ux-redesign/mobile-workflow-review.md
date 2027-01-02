# SOEICAM ERP mobile workflow review

1 January 2027

## Scope

The inventory covers all 84 page entries under the authenticated ERP layout, including detail pages, redirects and alternate entry points. A local dependency build resolved all 84 entries across 746 application source files. The review also traced sign-in, registration and password recovery through the two supported authentication providers. The separate development preview is a testing tool. The browser and workflow checks below use representative screens and synthetic records.

| Area | Page entries | Screens included |
| --- | ---: | --- |
| Finance and reporting | 24 | Accounting, cashier, cash handovers, expenses, payroll, Finance Pulse and Reports |
| Sales and customers | 17 | Sales, sales reports, customers, commercial agents, commercial performance, field sales, field customers, hôtesse and outlet reports |
| Stock, production and distribution | 26 | Inventory, item records, manufacturing, quality, expiry, traceability, assigned stock, distribution, driver, custody and supply chain |
| Purchasing | 6 | Purchases, goods receipts and suppliers |
| Management, people and administration | 11 | Home, cockpit, employees, team workspaces, approvals, approval history, field review, profile and administration |

## Findings and changes

| What made the work difficult | What the updated interface does |
| --- | --- |
| Ordinary record panels, icon backgrounds and actionable text all used similar greens. Light-green text could be hard to read on white. | Uses white cards and neutral gray backgrounds for ordinary information. A darker green identifies primary actions and selected destinations. Warnings carry words or amounts alongside color. |
| On phones, navigation competed with the content. Large shortcut tiles and persistent dashboard action bars reduced the available height. | Uses a shorter header, compact shortcuts and in-flow dashboard actions. Global search is available to eligible roles. More retains role filtering, and the module directory puts search ahead of profile editing and preferences. |
| The GM could read a daily figure, then have to select the period again or compare it to a differently calculated figure. | Tapping daily sales opens the sales report for that date. Tapping posted net profit opens the same date and posted-ledger basis in Reports. Treasury and receivables open their own workspaces. Overdue invoices show a count and amount, with the customer and invoice list available on expansion. |
| Cashiers had to scroll past stacked actions to see totals. Pending handovers needed context before confirmation. | Receive cash is the primary task. Petty cash and Daily savings sit beside each other. Expected and confirmed amounts are grouped. The cash desk shows the person, date, amount and status before confirmation. |
| The hôtesse’s daily task competed with counters, product choices and delivery history. | Record today’s sales comes first. The form keeps delivered quantities and reported retail sales distinct, widens product choices on phones and lets staff open delivery documents or optional feedback when needed. |
| Sales registers put several panels before the first receipt. Customer filters took several rows. | The sales summary shows total sales and cash at sale for the selected period. Customer balances carry their own all-date label. Customer search stays visible and one filter control opens zone and staff choices. |
| Purchasing put recent orders above the new-order action. Production and stock screens repeated secondary information. | Purchasing starts with the new-order action and a direct route to unpaid bills. Finished-stock lists emphasize available units. Production staff see recent batches ahead of the materials list and can open assembly history. |
| Report filters displaced the figures. Payroll cards repeated review controls. | Phone reports show the selected dates immediately and expand for editing. Treasury prioritizes transfers and keeps individual account detail available. Each payroll card shows the employee, amount and applicable review or payment action. |
| Generic register controls took space even when the user only wanted to find one record. | Search stays visible. A single control reveals the available sort and export options. Desktop users retain the table and its column sorting. |
| Approval actions appeared above the facts needed for a decision. Drivers in transit had to scroll through every vehicle stock line to reach the next stop. | Pending approvals show the reference, requester or summary, amount, date and status before the actions. An active delivery run summarizes its load and keeps stops, outcome controls and the load receipt accessible. |

## Comparison with accounting products

| Product | Documented interaction | Application to SOEICAM |
| --- | --- | --- |
| QuickBooks Online | Mobile dashboard cards show open or overdue invoices and open the related information. [Intuit’s mobile dashboard guide](https://quickbooks.intuit.com/learn-support/en-us/help-article/product-setup/business-dashboard-details-quickbooks-online-app/L46DORrt9_US_en_US) | Make the overdue count and amount visible before the invoice list. Give unpaid supplier bills a direct entry point. |
| Xero | The mobile Home tab shows a financial snapshot. Sales and Purchases let users tap a status or total to open its transactions. [Xero’s navigation guide](https://central.xero.com/0/article/Menus-icons-and-tabs-in-Xero) | Keep the next action within reach of the summary. A cashier can receive cash or open savings, while production and outlet staff get their own frequent tasks. |
| Sage Intacct | Role-based dashboards connect financial measures with supporting reports and source transactions. [Sage’s dashboard and audit guide](https://www.sage.com/en-us/blog/3-ways-sage-intacct-cuts-time-in-an-audit/) | Carry the period and accounting basis into the destination report. Restrict each shortcut to permitted modules and keep journal and invoice detail available for review. |

## Verification

- The light theme’s green foreground on white improved from a calculated **2.42:1 to 7.66:1**. The new body text is **15.22:1** and secondary text is **7.08:1** on white. These measurements apply to those specific color pairs. [WCAG text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
- Isolated browser checks exercised the header, navigation drawer and register in French and English at **320, 390, 768 and 1280 CSS pixels**. They checked horizontal overflow, control sizes and keyboard sorting. The French financial period control was also checked at **320, 360 and 1024 pixels**. [WCAG reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)
- A separate 320-pixel check caught the logo and register search collapsing when text was enlarged. After the fix, the shared controls fit at 100%, 150% and 200% text size across eight roles in French. Long customer names and navigation labels wrapped, and the search field retained 159 pixels of width at 200%.
- A hôtesse fixture showed **48 cups delivered** and **30 cups reported sold at 250 FCFA**, yielding **7,500 FCFA** in reported retail sales. Additional tests exercised purchase permissions, saved customer filters, mobile registers, payroll controls, reports, exports and date-specific financial links.
- Approval and delivery fixtures exercised own-expense approval restrictions, permitted decisions, and loading, transit and return views. Live employee sessions on physical devices and staff task timings remain unverified.

## Remaining limits

Assembly recipes and multi-line sales still need vertical scrolling when staff enter many products. Wide historical tables and administration tabs retain scrolling inside those controls. For a field trial, the most informative tasks to time are recording an outlet sale, identifying the next delivery stop, finding an unpaid bill and checking the journal behind a daily figure.

## Workflow changes on 2 January 2027

- The cashier can open **Record a transfer** or **Savings history** directly. After posting, the confirmation shows both accounts, the amount, the receipt and the journal reference. Staff with journal access can open the entry from there.
- A hôtesse with one branch awaiting a report sees that branch on the primary action. With several branches awaiting reports, she chooses one first. A returned report opens on its original date. The customer, branch and date stay in view while she enters quantities.
- On the GM dashboard, daily and monthly company invoice totals and commercial supply totals open their own posted documents for the displayed period. The outstanding receivables figure opens current customer balances, and treasury opens active treasury accounts.
- Receivables and payables each show the total outstanding and the portion overdue. Tapping either amount filters the list and its register export. The selected document dates and the date used to judge overdue status stay visible when returning from an invoice.

The hôtesse workflow passed 12 browser checks at 320 CSS pixels across English and French with synthetic branch assignments and reports.
