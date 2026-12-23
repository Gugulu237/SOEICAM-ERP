
/* localized-interface */
import { ui, uiMessage } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import {useUnsavedChanges} from '@/hooks/useUnsavedChanges';
import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import MobileCustomerHeader from '@/components/customers/MobileCustomerHeader';
import MobileCustomerForm from '@/components/customers/MobileCustomerForm';
import React, { useState, useEffect, useRef } from "react";
import { erp } from "@/api/erpClient";
import { Navigate, useBack, useNavigate, useParams } from "@/lib/router";
import PageHeader from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/use-toast";
import { formatXAF, formatDate } from "@/lib/formatters";
import CustomerFormHistory from '@/components/customers/CustomerFormHistory';
import StatusBadge from "@/components/shared/StatusBadge";
import { Save } from "lucide-react";
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { invokeFieldOps, errorMessage } from '@/lib/field-ops';
import { readAll } from '@/lib/field-pos';
import CustomerRemoval from '@/components/customers/CustomerRemoval';
import CustomerInputError,{issueAttributes} from '@/components/customers/CustomerInputError';
import {customerContactFields,customerInputIssue,focusCustomerInput} from '@/lib/customer-profile-input';
import DeliverySetupFields from '@/components/customers/DeliverySetupFields';

export default function CustomerForm() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const { id } = useParams();
  const phone=usePhoneLayout();
  const navigate = useNavigate(), goBack = useBack('/customers');
  const { toast } = useToast();
  const isEdit = !!id;
  const { isAdmin, role, loading: authLoading } = useCurrentUser();
  const requestKey = useRef(crypto.randomUUID()), submitting = useRef(false);
  const [agents, setAgents] = useState([]), [acquiredById, setAcquiredById] = useState(''), [acquisition, setAcquisition] = useState(null);
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState(''), [saveError, setSaveError] = useState(''), [reload, setReload] = useState(0);

  const [form, setForm] = useState({
    business_name: "", contact_person: "", phone: "", whatsapp: "", email: "",
    category: "shop", financial_centralization_mode: "centralized", address: "", town: "", neighbourhood: "",
    credit_limit: 0, max_overdue_days: 30, payment_terms_days: 0,
    parent_id: "", parent_name: "",
    is_active: true, notes: ""
  });
  const [mainPartners, setMainPartners] = useState([]);
  const [partnerType, setPartnerType] = useState("main");
  const [saving, setSaving] = useState(false);
  const [locating,setLocating]=useState(false);
  const [customerRecord, setCustomerRecord] = useState(null);

  useEffect(() => {
    if (authLoading || role==='commercial') return;
    let active = true;
    setLoading(true); setLoadError('');
    Promise.all([
      readAll(erp.entities.Customer, { $or: [{ parent_id: { $exists: false } }, { parent_id: "" }] }, 'business_name'),
      isEdit ? erp.entities.Customer.get(id) : null,
      !isEdit && isAdmin ? invokeFieldOps({ action: 'customerAcquisitionOptions' }).then(({ data }) => { if (data.error) throw Error(data.error); return data.employees; }) : [],
    ]).then(([parents, customer, staff]) => {
      if (!active) return;
      setMainPartners(parents.filter(row => !row.customer_removed_at && !row.parent_id && row.id!==id && (row.is_active!==false || row.id===customer?.parent_id))); setAgents(staff);
      if (isEdit) {
        if (!customer) throw Error(ui('Customer not found'));
        const c = customer; setCustomerRecord(c);
        setForm({
          business_name: c.business_name || '', contact_person: c.contact_person || '', phone: c.phone || '', whatsapp: c.whatsapp || '', email: c.email || '',
          category: c.category || 'shop', financial_centralization_mode: c.financial_centralization_mode || 'centralized',
          address: c.address || '', town: c.town || '', neighbourhood: c.neighbourhood || '', credit_limit: c.credit_limit || 0,
          max_overdue_days: c.max_overdue_days ?? 30, payment_terms_days: c.payment_terms_days || 0,
          parent_id: c.parent_id || '', parent_name: c.parent_name || '', is_active: c.is_active !== false, notes: c.notes || '',
          delivery_zone_id: c.delivery_zone_id || '', delivery_days: c.delivery_days || '', delivery_instructions: c.delivery_instructions || '',
          gps_lat: c.gps_lat, gps_lng: c.gps_lng, gps_accuracy_m: c.gps_accuracy_m, gps_captured_at: c.gps_captured_at,
        });
        setPartnerType(c.parent_id ? 'branch' : 'main');
        setAcquisition({ name: c.acquired_by_name || '', status: c.acquisition_verified || 'pending', registrar: c.registered_by_name || '', date: c.acquisition_date || '' });
      } else {
        const parent = new URLSearchParams(window.location.search).get('parent');
        if (parent) { setForm(f => ({ ...f, parent_id: parent })); setPartnerType('branch'); }
      }
    }).catch(failure => { if (active) setLoadError(errorMessage(failure)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, isEdit, isAdmin, authLoading, role, reload]);

  const baseline=useRef(null),signature=JSON.stringify([form,partnerType,acquiredById]);
  useEffect(()=>{if(!loading&&!loadError&&baseline.current===null)baseline.current=signature;},[loading,loadError,signature]);
  const markSaved=useUnsavedChanges(baseline.current!==null&&signature!==baseline.current);

  const fields = useRef(null), [showIssue,setShowIssue] = useState(false);
  const phoneRequired = !isEdit && Boolean(acquiredById);
  const issue = customerInputIssue(form,{branch:partnerType==='branch',phoneRequired,original:customerRecord});
  const visibleIssue = showIssue ? issue : null;
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  async function handleSave() {
    if (locating || loading || loadError || submitting.current) return;
    if (issue) {
      setShowIssue(true);
      focusCustomerInput(fields.current,issue.field);
      return;
    }
    submitting.current = true; setSaving(true); setSaveError('');
    try {
      const parentId = partnerType === "branch" ? form.parent_id : "";
      const payload = {
        ...form, business_name:form.business_name.trim(), phone:form.phone.trim(), email:form.email.trim(),
        parent_id: parentId,
        parent_name: parentId ? mainPartners.find(c => c.id === parentId)?.business_name || "" : "",
      };
      let savedId=id;
      if (isEdit) {
        await erp.entities.Customer.update(id, payload);
      } else if (isAdmin) {
        const { parent_name: _parentName, ...customer } = payload; void _parentName;
        const { data } = await invokeFieldOps({ action: 'registerManagedCustomer', customer, acquiredById, requestKey: requestKey.current });
        if (data.error) throw Error(data.error);
        savedId=data.customer?.id;
      } else {
        const count = (await erp.entities.Customer.filter({})).length;
        const customer=await erp.entities.Customer.create({ ...payload, customer_number: `C-${String(count + 1).padStart(4, "0")}` });
        savedId=customer?.id;
      }
      markSaved();
      toast({ title: ui("Saved") });
      navigate('/customers?view=list'+(savedId?'&customer='+encodeURIComponent(savedId):''));
    } catch (e) {
      setSaveError(errorMessage(e));
      toast({ title: ui("Error"), description: e.message, variant: "destructive" });
    }
    submitting.current = false; setSaving(false);
  }

  const invCols = [
    { key: "invoice_number", label: ui("Invoice #") },
    { key: "invoice_date", label: ui("Date"), render: v => formatDate(v) },
    { key: "total", label: ui("Total"), render: v => formatXAF(v), className: "text-right" },
    { key: "balance", label: ui("Balance"), render: v => formatXAF(v), className: "text-right" },
    { key: "status", label: ui("Status"), render: v => <StatusBadge status={v} /> },
  ];

  const pmtCols = [
    { key: "payment_number", label: ui("Payment #") },
    { key: "payment_date", label: ui("Date"), render: v => formatDate(v) },
    { key: "amount", label: ui("Amount"), render: v => formatXAF(v), className: "text-right" },
    { key: "payment_method", label: ui("Method") },
    { key: "status", label: ui("Status"), render: v => <StatusBadge status={v} /> },
  ];

  if(role==='commercial')return <Navigate to={'/customers?'+(isEdit?'customer='+encodeURIComponent(id):'new=1'+(new URLSearchParams(window.location.search).get('parent')?'&parent='+encodeURIComponent(new URLSearchParams(window.location.search).get('parent')):''))} replace/>;
  return (
    <div>
      {phone?<MobileCustomerHeader title={isEdit?form.business_name:ui('New customer')} subtitle={isEdit?ui('Customer details'):ui('Identity, zone and delivery location')} back={{onClick:goBack,label:ui('Back'),disabled:saving}}/>:<PageHeader
        title={isEdit ? form.business_name : ui(partnerType==='branch'?'Add branch':'New customer')}
        back={{onClick:goBack,label:ui(" Back"),disabled:saving}}
      />}
      {loading && <p role="status" className="mb-4 text-sm text-slate-500">{ui("Loading customer setup...")}</p>}
      {loadError && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{uiMessage(loadError)} <button className="underline" onClick={() => setReload(value => value + 1)}>{ui("Retry")}</button></p>}
      {customerRecord?.customer_removed_at && <p className="mb-4 rounded-xl border bg-amber-50 p-3 text-sm">{ui("This customer is deleted from the directory. Restore it before editing.")}</p>}
      {isEdit&&customerRecord&&!customerRecord.customer_removed_at&&<Button className="mb-4" onClick={()=>navigate('/customers/new?parent='+encodeURIComponent(customerRecord.parent_id||id))}>{ui('Add branch')}</Button>}
      <fieldset ref={fields} disabled={loading || saving || !!loadError}>
      <Tabs defaultValue="details">
        {(!phone||isEdit)&&<TabsList>
          <TabsTrigger value="details">{ui("Details")}</TabsTrigger>
          {isEdit && <TabsTrigger value="invoices">{ui("Invoices")}</TabsTrigger>}
          {isEdit && <TabsTrigger value="payments">{ui("Payments")}</TabsTrigger>}
        </TabsList>}
        <TabsContent value="details" className="mt-4">
          {phone?<fieldset disabled={!!customerRecord?.customer_removed_at}><MobileCustomerForm issue={visibleIssue} phoneRequired={phoneRequired} form={form} setForm={setForm} partnerType={partnerType} setPartnerType={setPartnerType} mainPartners={mainPartners} agents={agents} acquiredById={acquiredById} setAcquiredById={setAcquiredById} isAdmin={isAdmin} isEdit={isEdit} acquisition={acquisition} saving={saving} locating={locating} disabled={loading||saving||!!loadError||!!customerRecord?.customer_removed_at} onBusyChange={setLocating} onSave={handleSave} saveError={saveError}/></fieldset>:<fieldset disabled={!!customerRecord?.customer_removed_at} className="bg-white rounded-xl border border-slate-200 p-4 sm:p-6 max-w-3xl">
            <section className="mb-5 space-y-3 rounded-xl border p-4"><label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input id="customer-is-branch" type="checkbox" checked={partnerType==='branch'} onChange={e=>{setPartnerType(e.target.checked?'branch':'main');if(!e.target.checked)set('parent_id','');}}/>{ui('This customer belongs to a main / parent customer')}</label>{partnerType==='branch'&&<label className="block text-sm">{ui('Main / parent customer')}<select id="customer-main-partner" required {...issueAttributes(visibleIssue,'parent_id')} aria-label={ui('Main / parent customer')} value={form.parent_id} onChange={e=>set('parent_id',e.target.value)} className="mt-1 h-11 w-full rounded-md border bg-white px-3"><option value="">{ui('Choose the parent customer')}</option>{mainPartners.map(c=><option key={c.id} value={c.id}>{c.business_name}</option>)}</select><CustomerInputError field="parent_id" issue={visibleIssue}/></label>}</section>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="customer-business-name">{ui(partnerType==='branch'?'Branch name *':'Business Name *')}</Label>
                <Input id="customer-business-name" required {...customerContactFields.business_name} {...issueAttributes(visibleIssue,'business_name')} value={form.business_name} onChange={e => set("business_name", e.target.value)} /><CustomerInputError field="business_name" issue={visibleIssue}/>
              </div>
              <div>
                <Label htmlFor="customer-contact-person">{ui("Contact Person")}</Label>
                <Input id="customer-contact-person" {...customerContactFields.contact_person} value={form.contact_person} onChange={e => set("contact_person", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="customer-phone">{ui("Phone")}{phoneRequired && ' *'}</Label>
                <Input id="customer-phone" type="tel" required={phoneRequired} {...customerContactFields.phone} {...issueAttributes(visibleIssue,'phone')} value={form.phone} onChange={e => set("phone", e.target.value)} /><CustomerInputError field="phone" issue={visibleIssue}/>
              </div>
              <div>
                <Label htmlFor="customer-whatsapp">{ui("WhatsApp")}</Label>
                <Input id="customer-whatsapp" type="tel" {...customerContactFields.whatsapp} value={form.whatsapp} onChange={e => set("whatsapp", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="customer-email">{ui("Email")}</Label>
                <Input id="customer-email" type="email" {...customerContactFields.email} {...issueAttributes(visibleIssue,'email')} value={form.email} onChange={e => set("email", e.target.value)} /><CustomerInputError field="email" issue={visibleIssue}/>
              </div>
              <div>
                <Label htmlFor="customer-category">{ui("Category")}</Label>
                <Select value={form.category} onValueChange={v => set("category", v)}>
                  <SelectTrigger id="customer-category"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["supermarket", "minimarket", "wholesaler", "shop", "cash_customer", "institutional"].map(c => <SelectItem key={c} value={c}>{ui(c.replace(/_/g, " "))}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="customer-address">{ui("Address")}</Label>
                <Input id="customer-address" {...customerContactFields.address} value={form.address} onChange={e => set("address", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="customer-town">{ui("Town")}</Label>
                <Input id="customer-town" {...customerContactFields.town} value={form.town} onChange={e => set("town", e.target.value)} />
              </div>
              <div>
                <Label htmlFor="customer-neighbourhood">{ui("Neighbourhood")}</Label>
                <Input id="customer-neighbourhood" {...customerContactFields.neighbourhood} value={form.neighbourhood} onChange={e => set("neighbourhood", e.target.value)} />
              </div>
            </div>
            <details className="mt-5 rounded-xl border p-4">
              <summary className="cursor-pointer text-sm font-medium">{ui("Billing details")}</summary>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Label htmlFor="customer-payment-organization">{ui("Payment Organization")}</Label>
                <Select value={form.financial_centralization_mode} onValueChange={v => set("financial_centralization_mode", v)}>
                  <SelectTrigger id="customer-payment-organization"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="centralized">{ui("Centralized — headquarters pays for all branches")}</SelectItem>
                    <SelectItem value="decentralized">{ui("Decentralized — each branch pays its own invoices")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="customer-credit-limit">{ui("Credit Limit (XAF)")}</Label>
                <Input id="customer-credit-limit" type="number" min="0" max="1000000000000" inputMode="decimal" {...issueAttributes(visibleIssue,'credit_limit')} value={form.credit_limit} onChange={e => set("credit_limit", Number(e.target.value))} /><CustomerInputError field="credit_limit" issue={visibleIssue}/>
              </div>
              <div>
                <Label htmlFor="customer-payment-terms">{ui("Payment Terms (days)")}</Label>
                <Input id="customer-payment-terms" type="number" min="0" max="3650" step="1" inputMode="numeric" {...issueAttributes(visibleIssue,'payment_terms_days')} value={form.payment_terms_days} onChange={e => set("payment_terms_days", Number(e.target.value))} /><CustomerInputError field="payment_terms_days" issue={visibleIssue}/>
              </div>
            </div>
            </details>
            {!isEdit && isAdmin && <section className="mb-5 space-y-2 rounded-xl border bg-slate-50 p-4"><label htmlFor="customer-acquired-by" className="block text-sm font-medium">{ui("Acquired by (employee)")}</label><select id="customer-acquired-by" value={acquiredById} onChange={event => setAcquiredById(event.target.value)} className="h-11 w-full rounded-md border bg-white px-3 text-sm"><option value="">{ui("No employee acquisition credit")}</option>{agents.map(agent => <option key={agent.id} value={agent.id}>{agent.full_name}</option>)}</select><p className="text-xs leading-5 text-slate-600">{ui("Select the Commercial employee who found this customer. Their acquisition and configured commission are tracked on their account after verification. Your administrator account remains the registrar.")}</p>{acquiredById && <p className="text-xs text-slate-800">{ui("The new acquisition will await GM verification before its customer bonus counts. This does not create a salary payment.")}</p>}</section>}
            {isEdit && acquisition?.name && <section className="mb-5 rounded-xl border bg-slate-50 p-4 text-sm"><p>{ui("Acquired by ")}<strong>{acquisition.name}</strong> / {acquisition.date}</p><p className="mt-1 text-xs text-slate-500">{ui("Acquisition: ")}{acquisition.status.replaceAll('_', ' ')}</p>{acquisition.registrar && <p className="mt-1 text-xs text-slate-500">{ui("Registered by ")}{acquisition.registrar}</p>}<p className="mt-2 text-xs text-slate-500">{ui("Acquisition history is preserved. Verify customer acquisitions in Customers, Acquisition review.")}</p></section>}
            <div className="mt-5"><DeliverySetupFields value={form} onChange={changes=>setForm(f=>({...f,...changes}))} disabled={saving} onBusyChange={setLocating}/></div>
            {saveError && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{uiMessage(saveError)}</p>}
            <div className="mt-6 flex gap-3">
              <Button onClick={handleSave} disabled={saving || locating || loading || !!loadError}><Save size={16} className="mr-1" /> {saving ? ui("Saving...") : ui("Save")}</Button>
            </div>
          </fieldset>}
        </TabsContent>
        {isEdit && (
          <TabsContent value="invoices" className="mt-4">
            <CustomerFormHistory key={id} customerId={id} kind="invoices" columns={invCols}/>
          </TabsContent>
        )}
        {isEdit && (
          <TabsContent value="payments" className="mt-4">
            <CustomerFormHistory key={id} customerId={id} kind="payments" columns={pmtCols}/>
          </TabsContent>
        )}
      </Tabs>
      </fieldset>
      {isEdit && isAdmin && customerRecord && <section className="mt-6 max-w-3xl rounded-xl border border-red-100 bg-white p-4"><CustomerRemoval customer={customerRecord} disabled={saving || locating || loading || !!loadError} onDone={customer => navigate(customer.customer_removed_at ? "/customers" : "/customers?view=list&customer=" + encodeURIComponent(customer.id))} /></section>}
    </div>
  );
}
