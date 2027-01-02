import { readAll } from '@/lib/field-pos';
import PartyLedgerOverview from '@/components/accounting/PartyLedgerOverview';
import {documentRegisterSections} from '@/lib/operational-workbooks';
import {documentBalanceRegister, documentPeriodMetadata} from '@/lib/party-statement-period';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useState, useEffect, useCallback } from "react";
import { erp } from "@/api/erpClient";
import { useNavigate, useBack } from "@/lib/router";
import { usePartyRegister } from "@/hooks/usePartyRegister";
import { formatAccountingXAF, formatDate } from "@/lib/formatters";
import PageHeader from "@/components/shared/PageHeader";
import StatusBadge from "@/components/shared/StatusBadge";
import AgingTable from "@/components/accounting/AgingTable";
import PartyStatement from "@/components/accounting/PartyStatement";
import DataTable from "@/components/shared/DataTable";
import NewBillDialog from "@/components/accounting/NewBillDialog";
import PayBillDialog from "@/components/accounting/PayBillDialog";
import {useCurrentUser} from '@/hooks/useCurrentUser';
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Plus, Banknote } from "lucide-react";

export default function Payables() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const navigate = useNavigate(), goBack = useBack("/accounting");
  const {principalRole,role}=useCurrentUser(),isPurchasingAdmin=(principalRole||role)==='admin';
  const [bills, setBills] = useState([]);
  const {tab,setTab,period,setPeriod,filter,selectBalance,dueAsOf} = usePartyRegister('bills');
  const [periodValid, setPeriodValid] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error,setError] = useState('');
  const [showNewBill, setShowNewBill] = useState(false);
  const [paySupplierId, setPaySupplierId] = useState(null);

  const load = useCallback(() => {
    setLoading(true);setError('');readAll(erp.entities.Bill,{},"-bill_date").then(setBills).catch(e=>setError(e.message)).finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const register = documentBalanceRegister(bills,'supplier',period,dueAsOf);
  const filterLabel = filter==='overdue' ? ui('Overdue') : filter==='open' ? ui('Total Outstanding') : ui('All');
  const metadata = [...documentPeriodMetadata(period),[ui('Balance filter'),filterLabel],[ui('Due dates checked as of'),dueAsOf]];

  const cols = [
    { key: "bill_number", label: ui("Bill #"), render: (v,row) => <span className="font-medium">{v}{row.opening_batch_id&&<small className="block text-xs font-normal text-slate-500">{ui("Opening balance")}</small>}</span> },
    { key: "supplier_name", label: ui("Supplier") },
    { key: "po_number", label: ui("PO #") },
    { key: "bill_date", label: ui("Date"), render: (v) => formatDate(v) },
    { key: "due_date", label: ui("Due"), render: (v) => formatDate(v) },
    { key: "total", label: ui("Total"), render: (v) => formatAccountingXAF(v) },
    { key: "balance", label: ui("Balance"), render: (v) => <span className="font-semibold">{formatAccountingXAF(v)}</span> },
    { key: "status", label: ui("Status"), render: (v) => <StatusBadge status={v} /> },
    {
      key: "actions", label: "", render: (v, bill) => bill.balance > 0 && bill.status !== "cancelled" && (isPurchasingAdmin||!bill.po_id) ? (
        <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setPaySupplierId(bill.supplier_id); }}>
          <Banknote size={14} className="mr-1" />{ui(" Pay")}</Button>
      ) : null,
    },
  ];

  if (loading) return <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-slate-200 border-t-primary rounded-full animate-spin" /></div>;

  if(error) return <p role="alert">{error}</p>;
  return (
    <div>
      <PageHeader back={{onClick:goBack,label:ui("Back")}}
        title={ui("Accounts Payable")}
        subtitle={ui("Supplier bills, payment allocation, aging and statements")}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={()=>navigate('/accounting/recurring-expenses')}>{ui('Recurring expenses')}</Button>
            <Button onClick={() => setShowNewBill(true)}><Plus size={16} className="mr-1" />{ui(" New Bill from PO")}</Button>

          </div>
        }
      />

      <PartyLedgerOverview statement={tab==='statement'} period={period} valid={periodValid}
        onChange={setPeriod} onValidityChange={setPeriodValid} register={register} dueAsOf={dueAsOf}
        filter={tab==='bills'?filter:null} onSelect={selectBalance}/>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="bills">{ui("Bills")}</TabsTrigger>
          <TabsTrigger value="aging">{ui("Aging")}</TabsTrigger>
          <TabsTrigger value="statement">{ui("Supplier Statement")}</TabsTrigger>
        </TabsList>
        <TabsContent value="bills" className="mt-4">
          {filter!=='all'&&<h2 className="mb-2 text-base font-semibold" aria-live="polite">{ui(filter==='overdue'?'Overdue bills':'Unpaid supplier bills')}</h2>}
          <DataTable exportDisabled={!periodValid} exportPeriod={period} workbookSections={rows=>documentRegisterSections(rows,'supplier',dueAsOf)} exportTitle="Supplier bills" exportMetadata={metadata} exportNotes={[ui('Current balances for bills dated in the selected period.')]} columns={cols} data={register[filter]} searchFields={["bill_number", "supplier_name", "po_number"]} />
        </TabsContent>
        <TabsContent value="aging" className="mt-4">
          <AgingTable exportDisabled={!periodValid} period={period} title="Supplier aging report" metadata={documentPeriodMetadata(period)} notes={[ui('Current balances for bills dated in the selected period.')]} asOf={dueAsOf} docs={register.open.map((b) => ({ party_name: b.supplier_name, reference: b.bill_number, document_date: b.bill_date, due_date: b.due_date, balance: b.balance }))} />
        </TabsContent>
        <TabsContent value="statement" className="mt-4">
          <PartyStatement partyType="supplier" period={period} exportDisabled={!periodValid} />
        </TabsContent>
      </Tabs>

      {showNewBill && <NewBillDialog onClose={() => setShowNewBill(false)} onCreated={() => { setShowNewBill(false); load(); }} />}
      {paySupplierId && <PayBillDialog supplierId={paySupplierId} onClose={() => setPaySupplierId(null)} onPaid={() => { setPaySupplierId(null); load(); }} />}
    </div>
  );
}
