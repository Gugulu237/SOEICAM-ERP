# Expired returns and dégustations

Open **Accounting → Expired returns & dégustations**. The Accountant and General Manager can post here. The same desk is accessible from Inventory. Use the warehouse disposal option for expired items still on the company's books.

**Collect Returns** starts with the sales point. Select the actual branch, the finished products and the counts collected. Enter the clean, usable cups or bottles actually recovered. The packaging store receives those units as available inventory and the outlet's shelf count decreases.

Under **Replacements owed**, leave **Replace all returned units** selected if the point is waiting for fresh goods. If the point already received recorded replacements or agreed to waive them, choose **No replacements owed**. Use **Set quantities by product** for a partial replacement. For example, if you collect five cups and two replacements were already recorded, enter three still owed. The collection receipt shows the original commitment for that branch.

On the supply form, select the customer and branch, then open **Outstanding replacements** and confirm the quantities physically delivered. You can also open **Outstanding replacements** from **Dégustations and exchanges** to deliver replacements without a sale. A partial delivery leaves the balance for the next visit. The delivery credits finished-goods inventory at the cost of the lots issued and debits customer replacement expense. Each delivery slip links back to the original collection.

For a late entry, select the actual delivery date. The ERP checks the open accounting period and verifies that the issued lots and their costs were available on that date. For an older collection with no replacement decision, the accountant checks the paper records and confirms how many units are still owed.

The receipt records the original issued cost, the recovered packaging value, the net loss, and its journal. For example, if expired items had cost 5,000 FCFA and six recovered cups are valued at 50 FCFA each:

| Posting | Debit (FCFA) | Credit (FCFA) |
|---|---:|---:|
| Expired Loss | 4,700 | |
| Inventory Assets → Recovered Packaging | 300 | |
| Original cost of goods sold | | 5,000 |

The original sale already reduced finished goods and recognized COGS. The credit reclassifies that cost. If no packaging is recovered, the entire 5,000 FCFA goes to Expired Loss. The ERP creates the dedicated expense account and posting rule with the first valid receipt if missing. No historic journal is rewritten. Reusing a recorded request returns the original receipt. Use a physical slip reference when available to help identify duplicate collections.

**Customer replacements** also appears on immediate exchanges recorded on a sale. In that workflow the replacement issue credits finished goods and charges its cost less any packaging recovered in the same journal to Customer replacements. The recovered cups or bottles are debited to **Inventory Assets → Recovered Packaging**. **Inventory losses/Gains** is the account for differences found during physical stock counts.

Fresh products supplied in an earlier exchange can also be collected. Their original exchange journal and outgoing stock lots establish the cost. The return credits the account charged for those replacements. Packaging recovered during the earlier exchange stays on its original receipt. The new receipt adds only the usable packaging collected now.

When a product was delivered more than once, the ERP uses the oldest remaining delivery first. It reserves costs already used by earlier returns and accounts for units sold at the outlet. For an edited sale it verifies the reversal, replacement journal and original stock issues. For an exhausted lot with a posted rounding correction it uses the documented loaded value when each issue's share reconciles to the cent. If evidence is incomplete, open the product's cost details to identify the delivery needing review. Packaging valuation uses the configured recoverable container and its unit cost.

**Issue Degustation** uses available company finished goods under centralized inventory. Select the products and quantities given away. The recipient is optional. The posting debits marketing expense and credits finished-goods inventory at the actual carrying value issued. It creates no sale, invoice, payment or treasury movement. The recent entries register links both kinds of posting to their journals.
