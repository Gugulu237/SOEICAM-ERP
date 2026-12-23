import {fieldCompensation} from '@/lib/field-compensation';
import EmployeeRemovalAction from './EmployeeRemovalAction';
import EmployeeSignInAction from './EmployeeSignInAction';

/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useEffect, useRef, useState } from "react";
import { erp } from "@/api/erpClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/use-toast";
import { ROLE_DEFINITIONS, normalizeRole } from "@/lib/permissions";
import RoleInfo from './RoleInfo';
import { usesClerk } from "@/lib/auth-provider";
import { inviteEmployee } from "@/lib/staff-invitations-client";
import {notifyRoleChanges} from '@/lib/role-permission-sync';
import { Save } from "lucide-react";

const EMPTY = {
  full_name: "", job_title: "", role: "", responsibilities: "", phone: "", email: "",
  contract_type: "permanent", base_salary: 0, payment_method: "bank_transfer", status: "active",
  user_id: "", user_email: "", bonus_plan: "", monthly_customer_target: "", monthly_supply_target: "",
  commission_rate_percent: "", new_customer_bonus: "",
};

const CONTRACTS = ["permanent", "temporary", "daily", "intern", "contractor"];
const STATUSES = ["active", "on_leave", "suspended", "terminated"];

function employeeFormValues(employee, roleDefinitions) {
  if (!employee) return EMPTY;
  const role = roleDefinitions.some(def => def.key === employee.role) ? employee.role : normalizeRole(employee.role) || employee.role;
  const plan = fieldCompensation(employee,roleDefinitions.find(def => def.key === role)?.template_role);
  return { ...EMPTY, ...employee, role, ...(plan && {base_salary:plan.base_salary, commission_rate_percent:plan.commission_rate_percent}) };
}

export default function EmployeeFormDialog({ open, onOpenChange, employee, employees, onSaved, roleDefinitions = ROLE_DEFINITIONS }) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const pending=useRef(false), formElement=useRef(null);
  const [showErrors,setShowErrors]=useState(false);
  const [form, setForm] = useState(EMPTY);
  const [users, setUsers] = useState([]);
  const [saving, setSaving] = useState(false);
  const [sendInvitation, setSendInvitation] = useState(usesClerk());
  const { toast } = useToast();

  useEffect(() => {
    if (!open) return;
    setShowErrors(false);
    setForm(employeeFormValues(employee, roleDefinitions));
    setSendInvitation(usesClerk() && !employee);
    if (employee) { setUsers([]); return; }
    let active=true;erp.entities.User.list().then(res => {if(active)setUsers(Array.isArray(res) ? res : res?.items || []);}).catch(()=>{if(active)setUsers([]);});return()=>{active=false;};
  }, [open, employee?.id]);

  const savedForm = employeeFormValues(employee, roleDefinitions);
  const profileDirty = !!employee && JSON.stringify(form) !== JSON.stringify(savedForm);

  const dutiesOf = (key) => (roleDefinitions.find(def => def.key === key)?.duties || []).join(' · ');

  const definitionOf = key => roleDefinitions.find(def => def.key === key);
  const set = (field) => (value) => setForm(f => ({ ...f, [field]: value }));

  // Picking a role prefills its standard duties, without wiping a custom description.
  const changeRole = (key) => setForm(f => {
    const previousDefault = f.role ? dutiesOf(f.role) : "";
    const keepCustom = f.responsibilities && f.responsibilities !== previousDefault;
    const previous = fieldCompensation({role:f.role},definitionOf(f.role)?.template_role);
    const next = fieldCompensation({role:key},definitionOf(key)?.template_role);
    const salary = !Number(f.base_salary) || !employee && Number(f.base_salary) === previous?.base_salary ? next?.base_salary ?? 0 : f.base_salary;
    const rate = f.commission_rate_percent == null || f.commission_rate_percent === '' || !employee && Number(f.commission_rate_percent) === previous?.commission_rate_percent
      ? next?.commission_rate_percent ?? '' : f.commission_rate_percent;
    return { ...f, base_salary:salary, commission_rate_percent:rate, role: key, responsibilities: keepCustom ? f.responsibilities : dutiesOf(key),...(!employee&&(key==='hotesse'||definitionOf(key)?.template_role==='hotesse')&&f.contract_type==='permanent'?{contract_type:'temporary'}:{}) };
  });

  const inviteOnSave=sendInvitation && !employee && !form.user_id;
  const errors = {};
  if (!(form.full_name || '').trim()) errors.full_name = ui('Enter the employee’s full name.');
  if (!(form.job_title || '').trim()) errors.job_title = ui('Enter the employee’s job title.');
  if (!employee && !definitionOf(form.role)) errors.role = ui('Select a system role.');
  const email=(form.email || '').trim();
  if ((inviteOnSave || (email && email !== (employee?.email || '').trim())) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = inviteOnSave ? ui('Enter a valid email to send the invitation.') : ui('Enter a valid email address.');
  }
  const invalidAmount=(value,max=Infinity)=>value!=null && value!=='' && (!Number.isFinite(Number(value)) || Number(value)<0 || Number(value)>max);
  if (invalidAmount(form.base_salary)) errors.base_salary=ui('Enter a non-negative base salary.');
  if (invalidAmount(form.commission_rate_percent,100)) errors.commission_rate_percent=ui('Enter a commission rate from 0 to 100%.');
  if (invalidAmount(form.new_customer_bonus,1e9)) errors.new_customer_bonus=ui('Enter a customer bonus between 0 and 1,000,000,000 FCFA.');
  if (invalidAmount(form.monthly_customer_target,1e6) || (form.monthly_customer_target!=null && !Number.isSafeInteger(Number(form.monthly_customer_target)))) errors.monthly_customer_target=ui('Enter a whole number of customers between 0 and 1,000,000.');
  if (invalidAmount(form.monthly_supply_target,1e12)) errors.monthly_supply_target=ui('Enter a supply target between 0 and 1,000,000,000,000 FCFA.');

  const fieldProps=key=>({
    id:'staff-'+key, 'aria-invalid':showErrors && errors[key] ? true : undefined,
    'aria-describedby':showErrors && errors[key] ? 'staff-error-'+key : undefined,
  });
  const fieldError=key=>showErrors && errors[key] && <span id={'staff-error-'+key} className="mt-1 block text-sm text-destructive">{errors[key]}</span>;
  const save = async event => {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    if (pending.current) return;
    const first=Object.keys(errors)[0];
    if (first) {
      setShowErrors(true);
      const field=formElement.current?.querySelector('#staff-'+first);
      const section=field?.closest('details');
      if(section)section.open=true;
      field?.focus();
      return;
    }
    pending.current=true;setSaving(true);
    const linked = users.find(u => u.id === form.user_id);
    const payload = {
      full_name: form.full_name.trim(),
      job_title: form.job_title.trim(),
      ...(definitionOf(form.role) ? { role: form.role } : {}),
      responsibilities: form.responsibilities,
      bonus_plan: form.bonus_plan,
      commission_rate_percent: form.commission_rate_percent === '' || form.commission_rate_percent == null ? null : Number(form.commission_rate_percent),
      new_customer_bonus: form.new_customer_bonus === '' || form.new_customer_bonus == null ? null : Number(form.new_customer_bonus),
      monthly_customer_target: form.monthly_customer_target === "" || form.monthly_customer_target == null ? null : Number(form.monthly_customer_target),
      monthly_supply_target: form.monthly_supply_target === "" || form.monthly_supply_target == null ? null : Number(form.monthly_supply_target),
      phone: (form.phone || '').trim(),
      email,
      contract_type: form.contract_type,
      base_salary: Number(form.base_salary) || 0,
      payment_method: form.payment_method,
      status: form.status,
      ...(!employee ? { user_id: form.user_id, user_email: linked?.email || "" } : {}),
    };
    try {
      const saved = employee?.id
        ? await erp.entities.Employee.update(employee.id, payload)
        : await erp.entities.Employee.create({
          ...payload,
          employee_number: `E-${String(employees.length + 1).padStart(4, "0")}`,
          start_date: new Date().toISOString().split("T")[0],
        });
      if(!employee || ['role','user_id','status'].some(key=>Object.hasOwn(payload,key)&&payload[key]!==employee[key]))notifyRoleChanges();
      let invitation = null, inviteError = null;
      if (inviteOnSave) {
        try { invitation = await inviteEmployee(saved.id); }
        catch (error) { inviteError = error; }
      }
      toast(inviteError
        ? { variant: 'destructive', title: ui("Employee saved, but invitation was not sent"), description: inviteError.message + ' Use Invite / check account in the employee action menu to retry.' }
        : { title: invitation?.status === 'invited' ? ui("Employee created and invitation sent") : invitation?.status === 'pending' ? ui("Employee saved; invitation already pending") : invitation?.status === 'existing_account' || invitation?.status === 'linked' ? ui("Employee saved; account can sign in") : employee ? ui("Employee updated") : ui("Employee created") });
      onOpenChange(false);
      onSaved();
    } catch (e) {
      toast({ variant: "destructive", title: ui("Could not save employee"), description: String(e?.message || e) });
    } finally {
      pending.current=false;setSaving(false);
    }
  };

  const currentRole = definitionOf(form.role);
  const host = (currentRole?.template_role || form.role) === 'hotesse';
  const payMethods={bank_transfer:ui("Bank transfer"),mobile_money:ui("Mobile money"),cash:ui("Cash")};
  const legacyRole = form.role && !currentRole ? form.role : null;

  return (
    <Dialog open={open} onOpenChange={value=>{if(!pending.current)onOpenChange(value);}}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{employee ? ui("Edit Employee") : ui("New Employee")}</DialogTitle>
          <DialogDescription>{ui("Set the role and responsibilities that decide this person's access.")}</DialogDescription>
        </DialogHeader>

        <form ref={formElement} noValidate autoComplete="off" onSubmit={save} className="space-y-5">
          <fieldset disabled={saving} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <legend className="mb-3 text-base font-semibold">{ui('Employee details')}</legend>
            <div className="sm:col-span-2"><Label htmlFor="staff-full_name">{ui("Full Name *")}</Label>
              <Input {...fieldProps('full_name')} required value={form.full_name || ''} onChange={e=>set('full_name')(e.target.value)}/>{fieldError('full_name')}</div>
            <div><Label htmlFor="staff-job_title">{ui("Job Title *")}</Label>
              <Input {...fieldProps('job_title')} required value={form.job_title || ''} onChange={e=>set('job_title')(e.target.value)} placeholder={ui("e.g. Salesperson, Driver")}/>{fieldError('job_title')}</div>
            <div><div className="flex items-center gap-1"><Label htmlFor="staff-role">{ui("System Role *")}</Label><RoleInfo role={currentRole}/></div>
              <Select value={form.role} onValueChange={changeRole}><SelectTrigger {...fieldProps('role')} aria-required={!employee}><SelectValue placeholder={ui("Select a role")}/></SelectTrigger>
                <SelectContent>{legacyRole && <SelectItem value={legacyRole}>{legacyRole}{ui(" (not a system role)")}</SelectItem>}
                  {roleDefinitions.map(role=><SelectItem key={role.key} value={role.key}>{role.label}</SelectItem>)}</SelectContent>
              </Select>{fieldError('role')}</div>
            <div className="sm:col-span-2"><Label htmlFor="staff-duties">{ui("Responsibilities")}</Label>
              <Textarea id="staff-duties" rows={2} value={form.responsibilities || ''} onChange={e=>set('responsibilities')(e.target.value)} placeholder={currentRole ? currentRole.summary : ui("Prefilled from the role - adjust if needed")}/></div>
          </fieldset>

          <fieldset disabled={saving} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <legend className="mb-3 text-base font-semibold">{ui('Contact and sign-in')}</legend>
            <div><Label htmlFor="staff-phone">{ui("Phone")}</Label>
              <Input id="staff-phone" type="tel" value={form.phone || ''} onChange={e=>set('phone')(e.target.value)}/></div>
            <div><Label htmlFor="staff-email">{ui('Email')}{inviteOnSave && ' *'}</Label>
              <Input {...fieldProps('email')} type="email" required={Boolean(inviteOnSave)} autoCapitalize="none" spellCheck={false} value={form.email || ''} onChange={e=>set('email')(e.target.value)}/>{fieldError('email')}</div>
            {employee ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 sm:col-span-2"><div className="min-w-0 text-sm"><p className="text-xs text-muted-foreground">{ui("Current sign-in email")}</p><p className="break-all">{employee.user_email || ui("Not linked")}</p></div><EmployeeSignInAction employee={employee} disabled={saving || profileDirty} onSaved={()=>{onOpenChange(false);onSaved?.();}}/>{profileDirty && <p className="w-full text-xs text-muted-foreground">{ui("Save profile changes before changing sign-in.")}</p>}</div>
              : <div className="sm:col-span-2"><Label htmlFor="staff-account">{ui("Linked user account")}</Label>
                <Select value={form.user_id || 'none'} onValueChange={v=>set('user_id')(v==='none'?'':v)}><SelectTrigger id="staff-account"><SelectValue placeholder={ui("Not linked")}/></SelectTrigger>
                  <SelectContent><SelectItem value="none">{ui("Not linked")}</SelectItem>{users.map(u=><SelectItem key={u.id} value={u.id}>{u.full_name || u.email}</SelectItem>)}</SelectContent></Select>
                <p className="mt-1 text-xs text-muted-foreground">{ui("Choose an existing ERP account, or leave this blank and invite the saved email. The verified login receives this employee's saved role.")}</p></div>}
            {usesClerk() && !employee && !form.user_id && <label className="flex items-start gap-3 rounded-xl border p-3 text-sm sm:col-span-2"><input type="checkbox" className="mt-1" checked={sendInvitation} onChange={event=>setSendInvitation(event.target.checked)}/><strong>{ui("Send sign-up invitation after saving")}</strong></label>}
          </fieldset>

          <fieldset disabled={saving} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <legend className="mb-3 text-base font-semibold">{ui('Contract and pay')}</legend>
            <div><Label htmlFor="staff-contract">{ui("Contract Type")}</Label><Select value={form.contract_type} onValueChange={set('contract_type')}><SelectTrigger id="staff-contract"><SelectValue/></SelectTrigger><SelectContent>{CONTRACTS.map(t=><SelectItem key={t} value={t}>{ui(t)}</SelectItem>)}</SelectContent></Select></div>
            <div><Label htmlFor="staff-status">{ui("Status")}</Label><Select value={form.status} onValueChange={set('status')}><SelectTrigger id="staff-status"><SelectValue/></SelectTrigger><SelectContent>{STATUSES.map(s=><SelectItem key={s} value={s}>{ui(s)}</SelectItem>)}</SelectContent></Select></div>
            <div><Label htmlFor="staff-base_salary">{ui("Base Salary (XAF)")}</Label><Input {...fieldProps('base_salary')} type="number" inputMode="decimal" min="0" value={form.base_salary ?? ''} onChange={e=>set('base_salary')(e.target.value)}/>{fieldError('base_salary')}</div>
            <div><Label htmlFor="staff-payment">{ui("Payment Method")}</Label><Select value={form.payment_method} onValueChange={set('payment_method')}><SelectTrigger id="staff-payment"><SelectValue/></SelectTrigger><SelectContent>{Object.entries(payMethods).map(([key,label])=><SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select></div>
          </fieldset>

          <details className="rounded-xl border px-3">
            <summary className="cursor-pointer py-3 font-semibold">{ui('Performance goals and bonuses')}</summary>
            <fieldset disabled={saving} aria-label={ui('Performance goals and bonuses')} className="grid min-w-0 gap-3 pb-4 sm:grid-cols-2">
              {(form.role==='commercial' || errors.monthly_customer_target || errors.monthly_supply_target) && <>
                <div><Label htmlFor="staff-monthly_customer_target">{ui("Monthly verified new customers")}</Label><Input {...fieldProps('monthly_customer_target')} type="number" inputMode="numeric" min="0" max="1000000" step="1" value={form.monthly_customer_target ?? ''} onChange={e=>set('monthly_customer_target')(e.target.value)} placeholder={ui("No target")}/>{fieldError('monthly_customer_target')}</div>
                <div><Label htmlFor="staff-monthly_supply_target">{ui("Monthly approved supplies (FCFA, incl. tax)")}</Label><Input {...fieldProps('monthly_supply_target')} type="number" inputMode="decimal" min="0" max="1000000000000" step="0.01" value={form.monthly_supply_target ?? ''} onChange={e=>set('monthly_supply_target')(e.target.value)} placeholder={ui("No target")}/>{fieldError('monthly_supply_target')}</div>
              </>}
              <div><Label htmlFor="staff-commission_rate_percent">{ui(host ? "Commission on confirmed reported sales (%)" : "Commission on net sales to acquired customers (%)")}</Label><Input {...fieldProps('commission_rate_percent')} type="number" inputMode="decimal" min="0" max="100" step="0.01" value={form.commission_rate_percent ?? ''} onChange={e=>set('commission_rate_percent')(e.target.value)} placeholder={ui("Not configured")}/>{fieldError('commission_rate_percent')}</div>
              {(!host || errors.new_customer_bonus) && <div><Label htmlFor="staff-new_customer_bonus">{ui("Bonus per verified new customer (FCFA)")}</Label><Input {...fieldProps('new_customer_bonus')} type="number" inputMode="decimal" min="0" max="1000000000" step="0.01" value={form.new_customer_bonus ?? ''} onChange={e=>set('new_customer_bonus')(e.target.value)} placeholder={ui("Not configured")}/>{fieldError('new_customer_bonus')}</div>}
              <div className="sm:col-span-2"><Label htmlFor="commercial-bonus-plan">{ui("Agreed bonus plan")}</Label><Textarea id="commercial-bonus-plan" value={form.bonus_plan || ''} maxLength={2000} rows={2} onChange={e=>set('bonus_plan')(e.target.value)} placeholder={ui("Record the agreed rates, targets, qualifying sales and review period.")}/>
              <p className="mt-1 text-xs text-muted-foreground">{ui(host ? "The monthly bonus uses confirmed daily sales reports from assigned points of sale." : "Dashboard estimates use current rates and monthly posted net sales, including credit, plus verified acquisitions. Free replacements and tax are excluded. Payment requires management review; changing rates recalculates the estimate.")}</p></div>
            </fieldset>
          </details>
          {showErrors && Object.keys(errors).length>0 && <p role="alert" className="text-sm font-medium text-destructive">{ui('Check the highlighted employee details.')}</p>}
          <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t bg-background py-2">
            <Button type="button" variant="outline" disabled={saving} onClick={()=>onOpenChange(false)}>{ui('Cancel')}</Button>
            <Button type="submit" disabled={saving}><Save size={16} className="mr-1"/>{ui(saving?'Saving.':employee?'Save changes':'Create employee')}</Button>
          </div>
        </form>
        {employee&&<div className="mt-4 border-t pt-3"><EmployeeRemovalAction employee={employee} onSaved={async()=>{await onSaved?.();onOpenChange(false);}}/></div>}
      </DialogContent>
    </Dialog>
  );
}
