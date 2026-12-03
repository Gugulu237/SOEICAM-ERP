import { readAll } from '@/lib/field-pos';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {documentRegisterSections} from '@/lib/operational-workbooks';
import {inDocumentPeriod, documentPeriodMetadata} from '@/lib/party-statement-period';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useState, useEffect, useCallback } from "react";
import { erp } from "@/api/erpClient";
import { useNavigate } from "@/lib/router";
import { formatXAF, formatDate } from "@/lib/formatters";
import { agingBucket } from "@/lib/ar-ap";
import PageHeader from "@/components/shared/PageHeader";
import KPICard from "@/components/shared/KPICard";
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

  const navigate = useNavigate();
  const {principalRole,role}=useCurrentUser(),isPurchasingAdmin=(principalRole||role)==='admin';
  const [bills, setBills] = useState([]);
  const [period, setPeriod] = useState({from:'', to:''});
  const [periodValid, setPeriodValid] = useState(true);
  const [tab, setTab] = useState('bills');
  const [loading, setLoading] = useState(true);
  const [error,setError] = useState('');
  const [showNewBill, setShowNewBill] = useState(false);
  const [paySupplierId, setPaySupplierId] = useState(null);

  const load = useCallback(() => {
    setLoading(true);setError('');readAll(erp.entities.Bill,{},"-bill_date").then(setBills).catch(e=>setError(e.message)).finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  const documents = bills.filter(row => inDocumentPeriod(row.bill_date, period));
  const open = documents.filter((b) => (b.balance || 0) > 0 && b.status !== "cancelled");
  const outstanding = open.reduce((s, b) => s + b.balance, 0);
  const overdue = open.filter((b) => agingBucket(b.due_date) !== "current").reduce((s, b) => s + b.balance, 0);

  const cols = [
    { key: "bill_number", label: ui("Bill #"), render: (v,row) => <span className="font-medium">{v}{row.opening_batch_id&&<small className="block text-xs font-normal text-slate-500">{ui("Opening balance")}</small>}</span> },
    { key: "supplier_name", label: ui("Supplier") },
    { key: "po_number", label: ui("PO #") },
    { key: "bill_date", label: ui("Date"), render: (v) => formatDate(v) },
    { key: "due_date", label: ui("Due"), render: (v) => formatDate(v) },
    { key: "total", label: ui("Total"), render: (v) => formatXAF(v) },
    { key: "balance", label: ui("Balance"), render: (v) => <span className="font-semibold">{formatXAF(v)}</span> },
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
      <PageHeader back={{onClick:() => navigate("/accounting"),label:ui(" Accounting")}}
        title={ui("Accounts Payable")}
        subtitle={ui("Supplier bills, payment allocation, aging and statements")}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={()=>navigate('/accounting/recurring-expenses')}>{ui('Recurring expenses')}</Button>
            <Button onClick={() => setShowNewBill(true)}><Plus size={16} className="mr-1" />{ui(" New Bill from PO")}</Button>

          </div>
        }
      />

      <div className="mb-4">
        <p className="mb-1 text-sm font-medium">{ui(tab === 'statement' ? 'Transaction date' : 'Bill date')}</p>
        <AccountingPeriodPicker {...period} onChange={setPeriod} onValidityChange={setPeriodValid} allowOpen />
      </div>
      {tab !== 'statement' && <><p className="mb-2 text-xs text-muted-foreground">{ui('Current balances for bills dated in the selected period.')}</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <KPICard title={ui("Total Outstanding")} value={formatXAF(outstanding)} subtitle={ui("{0} open bills", open.length)} />
        <KPICard title={ui("Overdue")} value={formatXAF(overdue)} subtitle={ui("Past due date")} color="text-red-600" />
        <KPICard title={ui("Bills")} value={documents.length} subtitle={ui("Bill date")} />
      </div></>}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="bills">{ui("Bills")}</TabsTrigger>
          <TabsTrigger value="aging">{ui("Aging")}</TabsTrigger>
          <TabsTrigger value="statement">{ui("Supplier Statement")}</TabsTrigger>
        </TabsList>
        <TabsContent value="bills" className="mt-4">
          <DataTable exportDisabled={!periodValid} exportPeriod={period} workbookSections={rows=>documentRegisterSections(rows,'supplier')} exportTitle="Supplier bills" exportMetadata={documentPeriodMetadata(period)} exportNotes={[ui('Current balances for bills dated in the selected period.')]} columns={cols} data={documents} searchFields={["bill_number", "supplier_name", "po_number"]} />
        </TabsContent>
        <TabsContent value="aging" className="mt-4">
          <AgingTable exportDisabled={!periodValid} period={period} title="Supplier aging report" metadata={documentPeriodMetadata(period)} notes={[ui('Current balances for bills dated in the selected period.')]} docs={open.map((b) => ({ party_name: b.supplier_name, reference: b.bill_number, document_date: b.bill_date, due_date: b.due_date, balance: b.balance }))} />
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
