import { readAll } from '@/lib/field-pos';
import PartyLedgerOverview from '@/components/accounting/PartyLedgerOverview';
import {documentRegisterSections} from '@/lib/operational-workbooks';
import {documentBalanceRegister, documentPeriodMetadata} from '@/lib/party-statement-period';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useState, useEffect } from "react";
import { erp } from "@/api/erpClient";
import { Link, useNavigate, useBack } from "@/lib/router";
import {useCurrentUser} from '@/hooks/useCurrentUser';
import { usePartyRegister } from "@/hooks/usePartyRegister";
import { formatAccountingXAF, formatDate } from "@/lib/formatters";
import { CUSTOMER_SALE_STATUSES, customerInvoiceDetailPath } from '@/lib/customer-mobile-summary';
import {customerReceivableFilter} from '@/lib/customer-receipt-status';
import PageHeader from "@/components/shared/PageHeader";
import StatusBadge from "@/components/shared/StatusBadge";
import AgingTable from "@/components/accounting/AgingTable";
import PartyStatement from "@/components/accounting/PartyStatement";
import DataTable from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Plus } from "lucide-react";

export default function Receivables() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const navigate = useNavigate(), goBack = useBack("/accounting");
  const {role,allowedModules} = useCurrentUser();
  const canViewCustomers = allowedModules ? allowedModules.includes('customers') : role==='admin';
  const [invoices, setInvoices] = useState([]);
  const {tab,setTab,period,setPeriod,filter,selectBalance,dueAsOf} = usePartyRegister('invoices');
  const [periodValid, setPeriodValid] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error,setError] = useState('');

  useEffect(() => {
    readAll(erp.entities.Invoice,{...customerReceivableFilter,status:{$in:CUSTOMER_SALE_STATUSES}},"-invoice_date")
      .then(setInvoices)
      .catch(e=>setError(e.message)).finally(() => setLoading(false));
  }, []);

  const register = documentBalanceRegister(invoices,'customer',period,dueAsOf);
  const filterLabel = filter==='overdue' ? ui('Overdue') : filter==='open' ? ui('Total Outstanding') : ui('All');
  const metadata = [...documentPeriodMetadata(period),[ui('Balance filter'),filterLabel],[ui('Due dates checked as of'),dueAsOf]];

  const cols = [
    { key: "invoice_number", label: ui("Invoice #"), render: (number,row) => {
      const target=canViewCustomers&&customerInvoiceDetailPath(row.customer_id,row);
      return <span className="font-medium">{target?<Link to={target} className="inline-flex min-h-11 items-center text-primary underline">{number}</Link>:number}{row.opening_batch_id&&<small className="block text-xs font-normal text-slate-500">{ui("Opening balance")}</small>}</span>;
    }},
    { key: "customer_name", label: ui("Customer") },
    { key: "invoice_date", label: ui("Date"), render: (i) => formatDate(i) },
    { key: "due_date", label: ui("Due"), render: (i) => formatDate(i) },
    { key: "total", label: ui("Total"), render: (i) => formatAccountingXAF(i) },
    { key: "amount_paid", label: ui("Paid"), render: (i) => formatAccountingXAF(i) },
    { key: "balance", label: ui("Balance"), render: (i) => <span className="font-semibold">{formatAccountingXAF(i)}</span> },
    { key: "status", label: ui("Status"), render: (i) => <StatusBadge status={i} /> },
  ];

  if (loading) return <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-primary rounded-full animate-spin" /></div>;

  if(error) return <p role="alert">{error}</p>;
  return (
    <div>
      <PageHeader back={{onClick:goBack,label:ui("Back")}}
        title={ui("Accounts Receivable")}
        subtitle={ui("Customer invoices, payment allocation, aging and statements")}
        actions={
          <div className="flex gap-2">
            <Button onClick={() => navigate("/accounting/payments/new")}><Plus size={16} className="mr-1" />{ui(" Receive Payment")}</Button>
            
          </div>
        }
      />

      <PartyLedgerOverview customer statement={tab==='statement'} period={period} valid={periodValid}
        onChange={setPeriod} onValidityChange={setPeriodValid} register={register} dueAsOf={dueAsOf}
        filter={tab==='invoices'?filter:null} onSelect={selectBalance}/>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="invoices">{ui("Invoices")}</TabsTrigger>
          <TabsTrigger value="aging">{ui("Aging")}</TabsTrigger>
          <TabsTrigger value="statement">{ui("Customer Statement")}</TabsTrigger>
        </TabsList>
        <TabsContent value="invoices" className="mt-4">
          {filter!=='all'&&<h2 className="mb-2 text-base font-semibold" aria-live="polite">{ui(filter==='overdue'?'Overdue invoices':'Unpaid invoices')}</h2>}
          <DataTable exportDisabled={!periodValid} exportPeriod={period} workbookSections={rows=>documentRegisterSections(rows,'customer',dueAsOf)} exportTitle="Accounts receivable" exportMetadata={metadata} exportNotes={[ui('Current balances for invoices dated in the selected period.')]} columns={cols} data={register[filter]} searchFields={["invoice_number", "customer_name"]} />
        </TabsContent>
        <TabsContent value="aging" className="mt-4">
          <AgingTable exportDisabled={!periodValid} period={period} title="Customer aging report" metadata={documentPeriodMetadata(period)} notes={[ui('Current balances for invoices dated in the selected period.')]} asOf={dueAsOf} docs={register.open.map((i) => ({ party_name: i.customer_name, reference: i.invoice_number, document_date: i.invoice_date, due_date: i.due_date, balance: i.balance }))} />
        </TabsContent>
        <TabsContent value="statement" className="mt-4">
          <PartyStatement partyType="customer" period={period} exportDisabled={!periodValid} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
