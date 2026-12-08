
/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useState, useEffect } from "react";
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { getFinancePulse, topBy, pulsePreset } from "@/lib/finance-pulse";
import { formatXAF } from "@/lib/formatters";
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {businessDate} from '@/lib/business-date';
import PageHeader from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import CashPositionCard from "@/components/finance/CashPositionCard";
import MoneyFlowCard from "@/components/finance/MoneyFlowCard";
import BreakdownList from "@/components/finance/BreakdownList";
import { Receipt, ShoppingCart, Wallet, Trash2, TrendingUp, TrendingDown } from "lucide-react";

export default function FinancePulse() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const {principalRole,role,loading:authLoading}=useCurrentUser();
  const includePurchases=(principalRole||role)==='admin';
  const [period, setPeriod] = useState(() => pulsePreset('month'));
  const [error, setError] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if(authLoading)return;
    let active = true;
    setLoading(true);
    setError('');
    getFinancePulse(period, {includePurchases})
      .then(result => { if (active) setData(result); })
      .catch(reason => { if (active) setError(reason.message || ui('The records could not be loaded. Please retry.')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [period,includePurchases,authLoading]);

  const scale = data ? Math.max(data.sales, data.purchases, data.expenses, data.spoilage, 1) : 1;

  return (
    <div>
      <PageHeader
        title={ui("Finance Pulse")}
        subtitle={ui("Quick financial health check")}
      />
      <AccountingPeriodPicker {...period} onChange={setPeriod} maxDate={businessDate()} allowOpen className="mb-4">
        {[['today', 'Today'], ['week', 'This Week'], ['quarter', 'This Quarter']].map(([key, label]) => {
          const range = pulsePreset(key);
          const selected = range.from === period.from && range.to === period.to;
          return <Button key={key} size="sm" variant={selected ? 'default' : 'outline'} aria-pressed={selected}
            onClick={() => setPeriod(range)}>{ui(label)}</Button>;
        })}
      </AccountingPeriodPicker>

      {error ? <p role="alert" className="text-destructive">{error}</p> : loading || !data ? (
        <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-primary rounded-full animate-spin" /></div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
            <CashPositionCard total={data.cashTotal} cashByType={data.cashByType} accounts={data.accounts} />

            <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <MoneyFlowCard
                title={ui("Sales")} amount={data.sales} count={data.salesCount} countLabel="invoices"
                icon={Receipt} tone="green" share={(data.sales / scale) * 100}
                footer={`${formatXAF(data.collected)} collected · ${formatXAF(data.outstanding)} still owed`}
              />
              {includePurchases&&<MoneyFlowCard
                title={ui("Purchases")} amount={data.purchases} count={data.purchasesCount} countLabel="purchase orders"
                icon={ShoppingCart} tone="orange" share={(data.purchases / scale) * 100}
                footer="Materials, packaging & supplies ordered"
              />}
              <MoneyFlowCard
                title={ui("Operating Expenses")} amount={data.expenses} count={data.expensesCount} countLabel="payments"
                icon={Wallet} tone="blue" share={(data.expenses / scale) * 100}
                footer="Cash paid out from treasury accounts"
              />
              <MoneyFlowCard
                title={ui("Spoilage & Losses")} amount={data.spoilage} count={data.spoilageCount} countLabel="write-offs"
                icon={Trash2} tone="red" share={(data.spoilage / scale) * 100}
                footer={data.sales > 0 ? `${((data.spoilage / data.sales) * 100).toFixed(1)}% of sales value` : "Damaged & expired stock"}
              />
            </div>
          </div>

          {includePurchases&&<div className={`rounded-xl p-5 mb-4 border ${data.netPosition >= 0 ? "bg-green-50 border-green-200" : "bg-red-50 border-red-200"}`}>
            <div className="flex items-center gap-3">
              <span className={`w-11 h-11 rounded-lg flex items-center justify-center ${data.netPosition >= 0 ? "bg-green-100 text-green-600" : "bg-red-100 text-red-600"}`}>
                {data.netPosition >= 0 ? <TrendingUp size={22} /> : <TrendingDown size={22} />}
              </span>
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-500">{ui("Net Position")}</p>
                <p className={`text-2xl font-bold ${data.netPosition >= 0 ? "text-green-700" : "text-red-700"}`}>
                  {formatXAF(data.netPosition)}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">{ui("Sales ")}{formatXAF(data.sales)}{ui(" − Purchases ")}{formatXAF(data.purchases)}{ui(" − Expenses ")}{formatXAF(data.expenses)}{ui(" − Spoilage ")}{formatXAF(data.spoilage)}
                </p>
              </div>
            </div>
          </div>}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <BreakdownList
              title={ui("Where Expenses Went")}
              rows={topBy(data.expenseLines, "expense_account_name", "amount")}
              emptyMessage={ui("No expenses recorded in this period.")}
              barClass="bg-blue-500"
            />
            <BreakdownList
              title={ui("Biggest Spoilage Losses")}
              rows={topBy(data.spoilageLines, "product_name", "total_value")}
              emptyMessage={ui("No spoilage in this period — nothing lost.")}
              barClass="bg-red-500"
            />
          </div>
        </>
      )}
    </div>
  );
}