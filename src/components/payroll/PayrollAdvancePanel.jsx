import React,{useRef,useState} from 'react';
import {erp} from '@/api/erpClient';
import {businessDate} from '@/lib/business-date';
import {formatAccountingXAF,formatDate} from '@/lib/formatters';
import {ui,uiMessage} from '@/lib/i18n';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogHeader,DialogTitle} from '@/components/ui/dialog';

const kinds = {salary_advance:'Salary advance',employee_overdraft:'Employee overdraft'};
const selectStyle='h-11 w-full rounded-md border bg-white px-3 text-sm';
function Field({label,children}) {
  return <label className="block space-y-1 text-sm"><span>{ui(label)}</span>{children}</label>;
}

export default function PayrollAdvancePanel({data,onReload,disabled}) {
  const [form,setForm]=useState(null),[working,setWorking]=useState(false);
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[unconfirmed,setUnconfirmed]=useState(false);
  const busy=useRef(false),retry=useRef(null);
  const employees=data.advance_employees||[],advances=data.advances||[],treasury=data.treasury_accounts||[];
  function open(advance) {
    setError('');setNotice('');
    setForm(advance?{advance,accountId:'',date:businessDate(),reference:'',requestKey:crypto.randomUUID()}:
      {employeeId:'',kind:'salary_advance',amount:'',reference:'',requestKey:crypto.randomUUID()});
  }
  const set=(key,value)=>setForm(current=>({...current,[key]:value}));
  const disbursing=!!form?.advance;
  const till=treasury.find(account=>account.id===form?.accountId);
  const amount=Number(form?.amount);
  const valid=!!form?.reference?.trim()&&(disbursing
    ?!!till&&Number(till.balance)>=Number(form.advance.amount)&&!!form.date&&form.date<=businessDate()
    :!!form?.employeeId&&Number.isFinite(amount)&&amount>0&&Math.round(amount*100)/100===amount);
  async function submit(event) {
    event.preventDefault();
    if(busy.current||(!valid&&!retry.current))return;
    const body=retry.current||(disbursing
      ?{action:'disburseAdvance',advanceId:form.advance.id,accountId:form.accountId,date:form.date,
        reference:form.reference.trim(),requestKey:form.requestKey}
      :{action:'authorizeAdvance',employeeId:form.employeeId,kind:form.kind,amount,reference:form.reference.trim(),requestKey:form.requestKey});
    busy.current=true;setWorking(true);setError('');
    try{
      await erp.accounting.payroll(body);retry.current=null;setUnconfirmed(false);setForm(null);
      setNotice(ui(disbursing?'Employee advance paid':'Advance authorized for the Cashier'));
      await onReload();
    }catch(e){
      setError(uiMessage(e.message));
      if(Number(e.status)>=400&&Number(e.status)<500){retry.current=null;setUnconfirmed(false);}
      else{retry.current=body;setUnconfirmed(true);}
    }finally{busy.current=false;setWorking(false);}
  }
  return <section className="space-y-3 rounded-xl border bg-white p-4" aria-label={ui('Employee advances and overdrafts')}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">{ui('Employee advances and overdrafts')}</h2>
      {data.role==='admin'&&<Button variant="outline" disabled={disabled||!employees.length} onClick={()=>open(null)}>{ui('Authorize employee advance')}</Button>}
    </div>
    {notice&&<p role="status" className="text-sm text-green-800">{notice}</p>}
    {advances.map(advance=><div key={advance.id} className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm">
      <div><strong>{advance.party_name}</strong><p>{ui(kinds[advance.payroll_advance_kind])} · {formatAccountingXAF(advance.amount)}</p>
        <p className="text-xs text-muted-foreground">{advance.status==='approved'?ui('Authorized for payment'):ui('Unrecovered advance')+' · '+formatAccountingXAF(advance.remaining_amount)}{advance.payment_date?' · '+formatDate(advance.payment_date):''}</p>
      </div>{data.role==='cashier'&&advance.status==='approved'&&<Button variant="outline" disabled={disabled} onClick={()=>open(advance)}>{ui('Pay employee advance')}</Button>}
    </div>)}
    {!advances.length&&<p className="text-sm text-muted-foreground">{ui('No employee advances recorded.')}</p>}
    <Dialog open={!!form} onOpenChange={show=>{if(!show&&!busy.current&&!retry.current)setForm(null);}}>
      {form&&<DialogContent><DialogHeader><DialogTitle>{ui(disbursing?'Pay employee advance':'Authorize employee advance')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <fieldset disabled={working||unconfirmed} className="space-y-3">
            {disbursing?<><p className="text-sm"><strong>{form.advance.party_name}</strong> · {ui(kinds[form.advance.payroll_advance_kind])} · {formatAccountingXAF(form.advance.amount)}</p>
              <Field label="Pay from"><select required aria-label={ui('Advance treasury account')} className={selectStyle} value={form.accountId} onChange={e=>set('accountId',e.target.value)}>
                <option value="">{ui('Choose an account')}</option>{treasury.map(a=><option key={a.id} value={a.id}>{a.name} · {formatAccountingXAF(a.balance)}</option>)}
              </select></Field>
              <Field label="Payment date"><Input type="date" required max={businessDate()} value={form.date} onChange={e=>set('date',e.target.value)}/></Field>
              {till&&Number(till.balance)<Number(form.advance.amount)&&<p className="text-xs text-red-700">{ui('The payment exceeds the selected treasury balance.')}</p>}
            </>:<>
              <Field label="Employee"><select required aria-label={ui('Advance employee')} className={selectStyle} value={form.employeeId} onChange={e=>set('employeeId',e.target.value)}>
                <option value="">{ui('Choose an employee')}</option>{employees.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}
              </select></Field>
              <Field label="Advance type"><select className={selectStyle} aria-label={ui('Advance type')} value={form.kind} onChange={e=>set('kind',e.target.value)}>
                {Object.entries(kinds).map(([value,label])=><option key={value} value={value}>{ui(label)}</option>)}
              </select></Field>
              <Field label="Amount"><Input type="number" aria-label={ui('Advance amount')} min="0.01" step="0.01" required value={form.amount} onChange={e=>set('amount',e.target.value)}/></Field>
            </>}
            <Field label={disbursing?'Receipt / transfer reference':'Authorization reference'}><Input required maxLength={200} value={form.reference} onChange={e=>set('reference',e.target.value)}/></Field>
          </fieldset>
          {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
          <Button type="submit" disabled={working||(!valid&&!unconfirmed)}>{ui(unconfirmed?'Retry same request':disbursing?'Record advance payment':'Authorize employee advance')}</Button>
        </form></DialogContent>}
    </Dialog>
  </section>;
}
