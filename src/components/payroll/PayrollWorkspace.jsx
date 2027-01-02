import {usePhoneLayout} from '@/hooks/usePhoneLayout';
import MobilePayslipCard from './MobilePayslipCard';
import PayrollCommissionSources from './PayrollCommissionSources';
import PayrollSettlementPanel,{salaryStatus,salaryPaymentRows} from './PayrollSettlementPanel';
import PayrollSourceMatches,{initialSalaryMatches,salaryMatchReview} from './PayrollSourceMatches';
import PayrollAdvancePanel from './PayrollAdvancePanel';
import {ArrowLeft,MoreHorizontal} from 'lucide-react';
import React,{useCallback,useEffect,useRef,useState} from 'react';
import { ui,uiMessage,getLocale } from '@/lib/i18n';
import { useLocaleRender } from '@/lib/localization';
import { erp } from '@/api/erpClient';
import { useBack, useSearchParams } from '@/lib/router';
import { businessDate } from '@/lib/business-date';
import { formatDate,formatDateTime } from '@/lib/formatters';
import { PAYSLIP_MONEY_FIELDS,payslipAmounts,payrollReviewMonth,payrollRunMonth,payrollPaymentDateFloor,payrollAccrualSuggestion,salaryPaymentPreview } from '@/lib/payroll-values';
import AccountingPeriodPicker from '@/components/accounting/AccountingPeriodPicker';
import {isInDateRange} from '@/lib/accounting-period';
import PageHeader from '@/components/shared/PageHeader';
import DataTable from '@/components/shared/DataTable';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle } from '@/components/ui/dialog';

const formatXAF=value=>new Intl.NumberFormat(getLocale(),{maximumFractionDigits:2}).format(Number(value || 0))+' XAF';
const names={base_salary:'Base pay for this period',allowances:'Allowances',variable_pay:'Agreed performance / variable pay',unpaid_time_amount:'Validated unpaid time (XAF)',statutory_deductions:'Statutory withholding (XAF)',other_deductions:'Authorized recovery / withholding (XAF)'};
const control='h-10 w-full rounded-md border bg-white px-3 text-sm';
const draft=line=>({employee_advance_recovery:String(line.employee_advance_recovery || 0),...Object.fromEntries(PAYSLIP_MONEY_FIELDS.map(k=>[k,String(line[k] ?? 0)])),other_deductions:String(Number(line.other_deductions || 0)+Number(line.loan_repayment || 0)+Number(line.salary_advance || 0)),statutory_payable_account_id:line.statutory_payable_account_id || '',other_deduction_account_id:line.other_deduction_account_id || '',deduction_basis:line.deduction_basis || '',adjustment_reason:line.adjustment_reason || '',adjustment_reference:line.adjustment_reference || '',attendance_notes:line.attendance_notes || '',performance_notes:line.performance_notes || '',unpaid_days:String(line.unpaid_days || 0),late_minutes:String(line.late_minutes || 0),unpaid_time_eligible:line.unpaid_time_eligible===true,statutory_reviewed:line.statutory_reviewed===true});
const payrollMonthPattern=/^(20\d{2}|21\d{2}|2200)-(0[1-9]|1[0-2])$/;
function monthLabel(month) {
  return new Intl.DateTimeFormat(getLocale(),{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T12:00:00Z'));
}
function Field({label,children}) {return <label className="block space-y-1 text-sm"><span>{ui(label)}</span>{children}</label>;}
export default function PayrollWorkspace({embedded=false}) {
  useLocaleRender();
  const phone=usePhoneLayout(),back=useBack('/employees');
  const [params,setParams]=useSearchParams(),runId=params.get('run') || '',employeeFilter=params.get('employee')||'';
  const linkedMonth=params.get('month') || '';
  const handledMonth=useRef('');
  const [historyPeriod,setHistoryPeriod]=useState({from:'',to:''});
  const [registerFilter,setRegisterFilter]=useState(null),[salaryMatches,setSalaryMatches]=useState(null);
  const [selectedPayLineId,setSelectedPayLineId]=useState(''),[paymentUnresolved,setPaymentUnresolved]=useState(false);
  const [data,setData]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[form,setForm]=useState(null),[working,setWorking]=useState(false);
  const flight=useRef(null),busy=useRef(false),editing=useRef(false),createKey=useRef(crypto.randomUUID()),pendingSalary=useRef(null);
  editing.current=!!form;
  const load=useCallback(async(background=false)=>{
    if(background && (busy.current || editing.current || flight.current))return;
    flight.current?.abort();const controller=new AbortController();flight.current=controller;
    if(!background)setLoading(true);
    try{const response=await fetch('/api/accounting/payroll'+(runId?'?run='+encodeURIComponent(runId):''),{cache:'no-store',signal:controller.signal}),value=await response.json();if(!response.ok)throw Error(value.error);if(!controller.signal.aborted){setData(value);setError('');return value;}}
    catch(e){if(!controller.signal.aborted)setError(e.message);}
    finally{if(flight.current===controller){flight.current=null;setLoading(false);}}
  },[runId]);
  useEffect(()=>{load();const visible=()=>{if(document.visibilityState==='visible')load(true);};const timer=setInterval(visible,30000);window.addEventListener('focus',visible);document.addEventListener('visibilitychange',visible);return()=>{flight.current?.abort();clearInterval(timer);window.removeEventListener('focus',visible);document.removeEventListener('visibilitychange',visible);};},[load]);
  const save=async(input,message)=>{
    if(busy.current || (input.action==='approve' && (approvalDisabled || !accrualReady)))return;
    const salary=input.action==='pay';
    if(salary&&!pendingSalary.current&&!paymentReview?.valid)return;
    if(salary&&!pendingSalary.current)pendingSalary.current={input:structuredClone(input),form:structuredClone(form)};
    const payload=salary?pendingSalary.current.input:input;
    busy.current=true;setWorking(true);setError('');
    try{const saved=await erp.accounting.payroll(payload);if(input.action==='create')createKey.current=crypto.randomUUID();if(salary){pendingSalary.current=null;setPaymentUnresolved(false);}setForm(null);setNotice(ui(message));if(input.action==='create' && saved?.id && saved.id!==runId)setParams(q=>{q.set('run',saved.id);return q;});else await load();}
    catch(e){setError(e.message);if(salary){if(Number(e.status)>=400&&Number(e.status)<500){pendingSalary.current=null;setPaymentUnresolved(false);const fresh=await load();if(fresh)setForm(current=>current?.kind==='pay'?{...current,line:fresh.lines.find(line=>line.id===current.line.id)||current.line}:current);setError(e.message);}else setPaymentUnresolved(true);}}
    finally{busy.current=false;setWorking(false);}
  };
  const run=data?.run,isGM=data?.role==='admin',editable=isGM && ['draft','calculated','under_review'].includes(run?.status),canPay=data?.role==='cashier' && run?.status==='posted' && run?.payroll_workflow_version===2;
  const earnedMonth=payrollRunMonth(run);
  const posted=run?.status==='posted';
  const netLabel=posted?'Net payable':'Estimated net pay';
  const linkedPeriod=!runId && payrollMonthPattern.test(linkedMonth)?linkedMonth:'';
  const scopedRun=data?.runs.find(item=>payrollRunMonth(item)===linkedPeriod);
  useEffect(()=>{
    if(!linkedPeriod){handledMonth.current='';return;}
    if(!data || handledMonth.current===linkedPeriod)return;
    handledMonth.current=linkedPeriod;
    if(scopedRun){
      setParams(q=>{q.delete('month');q.set('run',scopedRun.id);return q;},{replace:true});
    }else if(isGM){
      setForm({kind:'new',period:linkedPeriod});
      setParams(q=>{q.delete('month');return q;},{replace:true});
    }
  },[linkedPeriod,data,scopedRun,isGM,setParams]);
  const missingApprovedMonth=linkedPeriod && data && !isGM && !scopedRun;
  const reviewsInPeriod=(data?.history || []).filter(row=>isInDateRange(row.created_date,historyPeriod));
  const visibleLines=(data?.lines||[]).filter(line=>!employeeFilter||line.employee_id===employeeFilter);
  const netChange=(data?.lines||[]).reduce((sum,line)=>sum+Number(line.net_pay||0)-Number(line.requested_base_salary??line.base_salary??0),0);
  const reviewed=data?.lines.filter(l=>l.payroll_reviewed_by).length || 0;
  const openSalary=line=>{if(loading||working||!canPay||!line||Number(line.outstanding_amount)<=0)return;setError('');setNotice('');setSelectedPayLineId(pendingSalary.current?.form?.line.id||line.id);setForm(pendingSalary.current?.form||{kind:'pay',line,amount:'',date:businessDate(),reference:'',accountId:'',requestKey:crypto.randomUUID(),paymentStart:payrollPaymentDateFloor(run),periodName:run.period_name});};
  const openApproval=()=>{if(approvalDisabled)return;setError('');setForm({kind:'approve',revision:run.payroll_revision,accrualDate:payrollAccrualSuggestion(earnedMonth,businessDate())});};
  const openLine=line=>{if(loading || working)return;setError('');setForm({kind:'line',line,values:draft(line),revision:run.payroll_revision});};
  const setSalaryField=(key,value)=>{if(working||paymentUnresolved)return;setForm(current=>current?.kind==='pay'?{...current,[key]:value}:current);};
  const set=(key,value)=>setForm(f=>({...f,values:{...f.values,[key]:value}}));
  let preview=null;try{if(form?.kind==='line')preview=payslipAmounts(form.values);}catch{/* Keep entered values visible for correction. */}
  const recoverableAdvance=Number(form?.line?.available_advance||0);
  const advanceRecoveryInvalid=editable&&Number(form?.values?.employee_advance_recovery||0)>recoverableAdvance;
  const priorWages=isGM&&run&&run.status!=='posted'?data.prior_salary_postings:null;
  const hasPriorWages=Number(priorWages?.amount)>0;
  const sources=priorWages?.sources||[],matchScope=run?.id+'|'+(priorWages?.token||'');
  const canMatch=hasPriorWages && priorWages.matchable===true && !!priorWages.token && sources.length>0;
  const matches=salaryMatches?.scope===matchScope?salaryMatches.rows:initialSalaryMatches(sources);
  const matchReview=salaryMatchReview(sources,matches,data?.lines||[]);
  const unmatchedWages=hasPriorWages && !(canMatch && matchReview.valid);
  const changeMatches=rows=>setSalaryMatches({scope:matchScope,rows});
  const approvalDisabled=loading || working || unmatchedWages || !data?.lines.length || reviewed!==data.lines.length;
  const priorWagesNotice=hasPriorWages && (canMatch ? <PayrollSourceMatches sources={sources} rows={matches} lines={data.lines} review={matchReview} onChange={changeMatches} disabled={loading||working}/> : <aside role="status" className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">
    <strong>{ui('Salary expense already posted for {0}',run.period_name)}</strong>
    <p>{formatXAF(priorWages.amount)} · {ui('Journal entries')}: {priorWages.journal_count}</p>
    <p>{ui('Reconcile the salary journal entries for this month before approving payroll.')}</p>
    {!!priorWages.journal_numbers?.length&&<details className="text-xs"><summary className="cursor-pointer">{ui('Journal references')}</summary>{priorWages.journals?.length ? <ul className="mt-1 flex flex-wrap gap-x-4">{priorWages.journals.map(journal=><li key={journal.id}><a className="inline-flex min-h-10 items-center font-semibold underline" href={'/accounting/journals/'+encodeURIComponent(journal.id)}>{journal.number}</a></li>)}</ul> : <p className="mt-1">{priorWages.journal_numbers.join(', ')}</p>}</details>}
  </aside>);
  const selectedAccount=data?.treasury_accounts.find(a=>a.id===form?.accountId);
  const paymentReview=form?.kind==='pay'?salaryPaymentPreview({...form,account:selectedAccount,minDate:form.paymentStart,maxDate:businessDate()}):null;
  const accrualMin=canMatch?sources.reduce((date,source)=>source.date>date?source.date:date,earnedMonth+'-01'):earnedMonth+'-01';
  const accrualMax=run?payrollAccrualSuggestion(earnedMonth,businessDate()):'',accrualReady=form?.kind==='approve'&&typeof form.accrualDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(form.accrualDate)&&Number.isFinite(Date.parse(form.accrualDate+'T12:00:00Z'))&&new Date(form.accrualDate+'T12:00:00Z').toISOString().slice(0,10)===form.accrualDate&&form.accrualDate.slice(0,7)===earnedMonth&&form.accrualDate>=accrualMin&&form.accrualDate<=accrualMax;
  const statusFilter=posted && registerFilter?.runId===run.id?registerFilter.status:'all';
  const filteredLines=statusFilter==='all'?visibleLines:visibleLines.filter(line=>salaryStatus(line)===statusFilter);
  const allPayments=salaryPaymentRows(data?.lines||[],data?.payments||[]);
  const visibleLineIds=new Set(filteredLines.map(line=>line.id));
  const registerPayments=allPayments.filter(payment=>visibleLineIds.has(payment.payroll_line_id));
  const paymentsInPeriod=registerPayments.filter(payment=>isInDateRange(payment.payment_date,historyPeriod));
  const selectStatus=status=>{setRegisterFilter({runId:run.id,status});setSelectedPayLineId('');};
  const selectedSettlement=filteredLines.some(line=>line.id===selectedPayLineId)?selectedPayLineId:employeeFilter&&visibleLines.length===1?visibleLines[0].id:'';
  const columns=[
    {key:'employee_name',label:ui('Employee'),render:(value,line)=><button type="button" className="text-left font-medium text-green-800 hover:underline" onClick={()=>openLine(line)}>{line.employee_current_name||value}<span className="block text-xs font-normal text-slate-500">{ui(line.employee_role_label||'')}{line.employee_data_changed?' · '+ui('Employee information changed'):''}</span></button>},
    {key:'requested_base_salary',label:ui('Requested base'),className:'text-right',render:(v,l)=>formatXAF(v ?? l.base_salary)},
    {key:'gross_pay',label:ui('Earned gross'),className:'text-right',render:formatXAF},
    {key:'net_pay',label:ui(netLabel),className:'text-right',render:formatXAF},
    ...(posted?[
    {key:'amount_paid',label:ui('Paid'),className:'text-right',render:formatXAF},
    {key:'outstanding_amount',label:ui('Outstanding'),className:'text-right',render:formatXAF},
    ]:[]),
    {key:'_review',label:ui('Review / settlement'),render:(_,l)=><span className="text-xs">{run.status==='posted'?l.outstanding_amount===0?Number(l.net_pay)===0?ui('No amount due'):ui('Paid'):l.amount_paid>0?ui('Partly paid'):ui('Awaiting payment'):l.payroll_reviewed_by?ui('Reviewed'):ui('Review required')}</span>},
    {key:'_action',label:ui('Actions'),render:(_,l)=><div className="flex gap-2"><Button size="sm" variant="outline" disabled={loading || working} onClick={()=>openLine(l)}>{editable?ui('Review payslip'):ui('View payslip')}</Button>{canPay && l.outstanding_amount>0 && <Button size="sm" disabled={loading || working} onClick={()=>openSalary(l)}>{ui('Pay salary')}</Button>}</div>},
  ];
  const today=businessDate(),reviewMonth=payrollReviewMonth(today);
  const needsReviewRun=isGM && !data.runs.some(item=>payrollRunMonth(item)===reviewMonth);
  const emptyPeriod=missingApprovedMonth?linkedPeriod:isGM && !run?reviewMonth:'';
  const requestedMonth=form?.kind==='new'?form.period:'';
  const validMonth=payrollMonthPattern.test(requestedMonth);
  const existingRun=validMonth && data?.runs.find(item=>payrollRunMonth(item)===requestedMonth);
  const openNew=()=>{setError('');setForm({kind:'new',period:needsReviewRun?reviewMonth:today.slice(0,7)});};
  function prepareMonth(){
    if(!validMonth || working)return;
    if(existingRun){
      setForm(null);
      setParams(q=>{q.set('run',existingRun.id);return q;});
      return;
    }
    const [year,month]=requestedMonth.split('-').map(Number);
    return save({action:'create',month,year,requestKey:createKey.current+'-'+requestedMonth},'Payroll prepared for review');
  }
  const newRunAction=isGM && <Button disabled={working || loading} onClick={openNew}>
    {needsReviewRun?ui('Prepare {0} payroll',monthLabel(reviewMonth)):ui('New payroll run')}
  </Button>;
  const payrollTools=<><Button variant="outline" disabled={loading || working} onClick={()=>load()}>{ui('Refresh')}</Button>{editable&&<Button variant="outline" disabled={loading||working} onClick={()=>save({action:'syncEmployees',runId:run.id,revision:Number(run.payroll_revision||0)},'Payroll updated from employee records')}>{ui('Update from employees')}</Button>}{(!phone||!needsReviewRun)&&newRunAction}</>;
  const periodPicker=<Field label="Payroll period"><select aria-label={ui('Payroll period')} className={control} value={missingApprovedMonth?'':run?.id || ''} disabled={working||paymentUnresolved} onChange={e=>setParams(q=>{q.delete('month');q.set('run',e.target.value);return q;})}>{emptyPeriod&&<option value="">{monthLabel(emptyPeriod)}</option>}{!data?.runs.length && !emptyPeriod && <option value="">{ui('No payroll runs yet')}</option>}{data?.runs.map(r=><option key={r.id} value={r.id}>{payrollRunMonth(r)?monthLabel(payrollRunMonth(r)):r.period_name} · {r.status==='posted'?ui('Approved'):ui('Under review')}</option>)}</select></Field>;
  const phoneTools=<details className="relative shrink-0"><summary aria-label={ui('Payroll tools')} className="flex h-11 w-11 cursor-pointer list-none items-center justify-center rounded-xl border bg-white [&::-webkit-details-marker]:hidden"><MoreHorizontal size={20}/></summary><div className="absolute right-0 top-14 z-40 flex w-[min(20rem,calc(100vw_-_2rem))] flex-col gap-3 rounded-xl border bg-white p-3 shadow-lg">{periodPicker}{payrollTools}{isGM&&run?.status==='approved'&&!run.journal_id&&<Button variant="outline" onClick={()=>setForm({kind:'return',reason:'',revision:run.payroll_revision||0})}>{ui('Return for review')}</Button>}</div></details>;
  return <div data-sleek-screen="payroll" className="space-y-4">
    {phone?<header className="flex items-center gap-3"><button type="button" aria-label={ui('Back')} onClick={back} className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border bg-white"><ArrowLeft size={20}/></button><div className="min-w-0 flex-1"><h1 className="text-xl font-bold leading-tight">{ui('Payroll')}</h1><p className="mt-0.5 text-xs text-muted-foreground">{emptyPeriod?monthLabel(emptyPeriod):run?.period_name?(earnedMonth?monthLabel(earnedMonth):run.period_name)+' · '+ui(run.status==='posted'?'Approved':'Under review'):'-'}</p></div>{phoneTools}</header>:<PageHeader title={ui('Payroll')} subtitle={embedded?undefined:ui('Review employee payslips, approve amounts and settle outstanding salaries.')} actions={payrollTools}/>}
    {error && !form && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">{uiMessage(error)}</p>}{notice && <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-900">{notice}</p>}
    {paymentUnresolved&&pendingSalary.current&&<div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3 text-xs"><p>{ui('A salary installment still needs confirmation. Resolve it before starting another payment.')}</p><Button variant="outline" disabled={working} onClick={()=>setForm(pendingSalary.current.form)}>{ui('Resolve salary payment')}</Button></div>}
    {loading && !data?<p role="status">{ui('Loading payroll...')}</p>:<>
      {!phone&&<div className="flex flex-wrap items-center justify-between gap-3">{periodPicker}{isGM && run?.status==='approved' && !run.journal_id && <Button variant="outline" onClick={()=>setForm({kind:'return',reason:'',revision:run.payroll_revision || 0})}>{ui('Return for review')}</Button>}{editable && <Button disabled={approvalDisabled} onClick={openApproval}>{ui('Approve & record payables')}</Button>}</div>}
      {isGM && (editable || !run) && (earnedMonth || emptyPeriod) && <p className="text-sm text-muted-foreground">{ui('Review salaries earned in {0}. Approval records the expense in that month’s profit and loss.',monthLabel(earnedMonth||emptyPeriod))}</p>}
      {phone&&needsReviewRun&&newRunAction}
      {form?.kind!=='approve'&&priorWagesNotice}
      {missingApprovedMonth && <p role="status" className="rounded-lg border p-3 text-sm">{ui('No approved payroll for {0}.',monthLabel(linkedPeriod))}</p>}
      {run && !missingApprovedMonth && <>{phone&&run.status!=='posted'&&<section aria-label={ui('Payroll summary')} className="rounded-xl border bg-white p-3">
        <p className="text-xs font-medium text-slate-600">{ui(netLabel)}</p>
        <strong className="block break-words text-xl tabular-nums text-slate-900">{formatXAF(run.total_net)}</strong>
        <dl className="mt-2 grid grid-cols-2 gap-3 border-t pt-2 text-xs">
          <div><dt className="text-slate-600">{ui('Review required')}</dt><dd className="text-sm font-bold">{data.lines.length-reviewed}</dd></div>
          <div><dt className="text-slate-600">{ui('Net change from requested base')}</dt><dd className="text-sm font-semibold tabular-nums">{(netChange>0?'+':'')+formatXAF(netChange)}</dd></div>
        </dl>
      </section>}<div className={(phone?'hidden ':'')+"flex flex-wrap gap-x-6 gap-y-2 rounded-lg border bg-white px-4 py-3 text-sm"}><span>{ui('Gross')}: <strong>{formatXAF(run.total_gross)}</strong></span><span>{ui(netLabel)}: <strong>{formatXAF(run.total_net)}</strong></span>{posted&&<><span>{ui('Paid')}: <strong>{formatXAF(run.total_paid)}</strong></span><span>{ui('Outstanding')}: <strong>{formatXAF(run.total_outstanding)}</strong></span></>}{editable && <span>{ui('Payslips reviewed')}: {reviewed}/{data.lines.length}</span>}</div>
      {phone&&<details className="rounded-xl border bg-white p-3 text-xs"><summary className="min-h-8 cursor-pointer font-semibold">{ui('Payroll totals')}</summary><dl className="mt-2 grid grid-cols-2 gap-3">{[[ui('Gross'),run.total_gross],...(posted?[[ui('Paid'),run.total_paid],[ui('Outstanding'),run.total_outstanding]]:[[ui(netLabel),run.total_net]])].map(([label,value])=><div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold">{formatXAF(value)}</dd></div>)}</dl></details>}
      {run.status==='posted'&&run.payroll_workflow_version===2&&<section aria-label={ui('Payroll accrual and settlement')} className="space-y-3 rounded-[22px] border bg-white p-4"><dl className="grid grid-cols-3 gap-3 text-sm">{[['Earned salary expense',run.total_gross],['Cash paid',run.total_paid],['Still payable',run.total_outstanding]].map(([label,value])=><div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{ui(label)}</dt><dd className="mt-1 break-words font-semibold tabular-nums">{formatXAF(value)}</dd></div>)}</dl><p className="text-xs leading-5 text-muted-foreground">{ui('Monthly salary expense is recorded once at approval. Unpaid salaries remain employee liabilities; only actual installments reduce treasury funds.')}</p><p className="text-xs text-muted-foreground">{ui('Expense accrual date')}: {run.payroll_posted_date||'—'} · {ui('Payment date starts from')}: {payrollPaymentDateFloor(run)||'—'}</p></section>}
      {run.status==='posted'&&run.payroll_workflow_version===2&&<PayrollSettlementPanel lines={visibleLines} filter={statusFilter} onFilter={selectStatus} payments={registerPayments} selectedId={selectedSettlement} onSelect={setSelectedPayLineId} onPay={openSalary} canPay={canPay} disabled={loading||working||paymentUnresolved}/>}
      {run.status==='posted' && <p className="text-xs text-slate-600">{ui('Approved by')}: {run.approved_by_name || run.approved_by} · {formatDateTime(run.approved_at)}{run.payroll_workflow_version!==2 && <strong className="ml-2 text-slate-800">{ui('Historical posting — accounting reconciliation is required before payment.')}</strong>}</p>}
      {employeeFilter&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3 text-xs"><p>{ui('Employee payslips')}: {visibleLines[0]?.employee_current_name||visibleLines[0]?.employee_name||ui('No payslip in this run')}</p><button type="button" className="min-h-11 font-semibold text-primary underline" onClick={()=>setParams(q=>{q.delete('employee');return q;})}>{ui('Show all employees')}</button></div>}
      {editable&&<Field label="Review payslip"><select aria-label={ui('Review payslip')} className={control}
        value={form?.kind==='line'?form.line.id:''} disabled={loading||working} onChange={event=>{const line=visibleLines.find(row=>row.id===event.target.value);if(line)openLine(line);}}>
        <option value="">{ui('Choose an employee')}</option>{visibleLines.map(line=><option key={line.id} value={line.id}>{line.employee_current_name||line.employee_name} · {formatXAF(line.net_pay)} · {ui(line.payroll_reviewed_by?'Reviewed':'Review required')}{line.start_after_payroll_month?' · '+ui('Starts on {0}',formatDate(line.start_after_payroll_month)):''}</option>)}
      </select></Field>}
      <DataTable mobileRow={line=><MobilePayslipCard line={line} posted={run.status==='posted'} editable={editable} canPay={canPay} disabled={loading||working} onOpen={()=>openLine(line)} onPay={()=>openSalary(line)}/>} columns={columns} data={filteredLines} stateKey="payroll-hierarchy" searchFields={['employee_name','employee_current_name','employee_role_label']} emptyMessage={ui(statusFilter==='all'?'No employee payslips in this run.':'No employees with this payment status.')}/>
      {(!!registerPayments.length || !!data.history.length) && <AccountingPeriodPicker {...historyPeriod} allowOpen onChange={setHistoryPeriod}/>}
      {!!registerPayments.length && <details className="rounded-lg border bg-white p-4"><summary className="cursor-pointer text-sm font-semibold">{ui('Salary payment history')}</summary><div className="mt-3 overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr>{['Employee','Date','Amount','Account','Reference','Recorded by'].map(t=><th key={t} className="p-2">{ui(t)}</th>)}</tr></thead><tbody>{!paymentsInPeriod.length && <tr><td colSpan={6} className="p-2">{ui('No records found')}</td></tr>}{paymentsInPeriod.map(p=><tr key={p.id} className="border-t"><td className="p-2">{p.party_name}</td><td className="p-2">{p.payment_date}</td><td className="p-2">{formatXAF(p.amount)}</td><td className="p-2">{p.treasury_account_name||'—'}</td><td className="p-2">{p.prior_journal_id?<a className="underline" href={'/accounting/journals/'+encodeURIComponent(p.prior_journal_id)}>{p.reference}</a>:p.reference}</td><td className="p-2">{p.payroll_cashier_name || p.posted_by || '—'}</td></tr>)}</tbody></table></div></details>}
      {!!data.history.length && <details className="rounded-lg border bg-white p-4"><summary className="cursor-pointer text-sm font-semibold">{ui('Payroll review history')}</summary><div className="mt-3 space-y-3">{!reviewsInPeriod.length && <p className="text-sm">{ui('No records found')}</p>}{reviewsInPeriod.map(e=><div key={e.id} className="border-t pt-2 text-xs"><p>{e.description}</p>{e.reason && <p className="text-slate-600">{e.reason}</p>}<p className="text-slate-600">{e.user_name || e.user_id} · {formatDateTime(e.created_date)}</p></div>)}</div></details>}</>}
      {data?.advances&&<PayrollAdvancePanel data={data} onReload={load} disabled={loading||working||paymentUnresolved}/>}
    </>}
    {phone&&editable&&<div data-mobile-action-bar className="border-t bg-white pt-3"><Button className="min-h-14 w-full rounded-xl" disabled={approvalDisabled} onClick={openApproval}>{ui('Approve & record payables')}</Button></div>}
    <Dialog open={!!form} onOpenChange={open=>{if(!open && !busy.current){setForm(null);setError('');}}}><DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto" onEscapeKeyDown={e=>{if(working)e.preventDefault();}} onPointerDownOutside={e=>{if(working)e.preventDefault();}}><DialogHeader><DialogTitle>{form?.kind==='line'?ui('Payslip — {0}',form.line.employee_name):form?.kind==='pay'?ui('Salary installment — {0}',form.line.employee_name):form?.kind==='return'?ui('Return payroll for review'):form?.kind==='approve'?ui('Approve reviewed payroll'):ui('New payroll run')}</DialogTitle><DialogDescription>{form?.kind==='new'?ui('Choose the month the salaries were earned.'):form?.kind==='pay'?form.periodName:run?.period_name}</DialogDescription></DialogHeader>
      {form?.kind==='new' && <fieldset disabled={working} className="space-y-4">
        <Field label="Payroll period"><Input aria-label={ui('Payroll period')} type="month" min="2000-01" max="2200-12" value={requestedMonth} onChange={e=>setForm(f=>({...f,period:e.target.value}))}/></Field>
        <p className="text-sm text-muted-foreground">{existingRun?ui('A payroll run already exists for this period. Open that run instead.'):ui('Approval records salary expense and salaries payable for this month. Record each payment when money is paid.')}</p>
        <Button disabled={working || !validMonth} onClick={prepareMonth}>{existingRun?ui('Open Payroll'):working?ui('Saving...'):ui('Prepare salary requests')}</Button>
      </fieldset>}
      {form?.kind==='line'&&<p className="text-sm text-slate-600">{ui(form.line.employee_role_label||'')} · {ui('Current employee base')}: {formatXAF(form.line.employee_current_base_salary??form.line.requested_base_salary??form.line.base_salary)}{form.line.employee_data_changed&&<strong className="ml-2 text-slate-800">{ui('Employee information changed; review these details before approval.')}</strong>}</p>}
      {editable&&form?.kind==='line'&&form.line.start_after_payroll_month&&<p role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">{ui('This employee starts on {0}, after this payroll month. Check the amount earned before saving the payslip.',formatDate(form.line.start_after_payroll_month))}</p>}
      {isGM&&form?.kind==='line'&&<PayrollCommissionSources line={form.line}/>}
      {form?.kind==='line' && <fieldset disabled={working || !editable} className="space-y-4"><div className="rounded-md bg-slate-50 p-3 text-xs">{ui('Requested base')}: {formatXAF(form.line.requested_base_salary ?? form.line.base_salary)} · {ui('This period only; the employee contract salary is retained.')}</div>
      {form.line.sales_earnings && <dl className="grid gap-3 rounded-lg border p-3 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-slate-600">{ui(form.line.sales_earnings.basis==='confirmed_reports'?'Confirmed reported sales':'Net revenue from acquired customers')}</dt><dd>{formatXAF(form.line.sales_earnings.eligible_sales)}</dd></div>
        <div><dt className="text-xs text-slate-600">{ui('Calculated sales commission ({0}%)',form.line.sales_earnings.commission_rate_percent)}</dt><dd>{formatXAF(form.line.sales_earnings.commission)}</dd></div>
      </dl>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{PAYSLIP_MONEY_FIELDS.map(key=><Field key={key} label={key==='variable_pay'&&form.line.sales_earnings?'Performance pay including sales commission':names[key]}><Input aria-label={ui(key==='variable_pay'&&form.line.sales_earnings?'Performance pay including sales commission':names[key])} type="number" min="0" step="0.01" value={form.values[key]} onChange={e=>set(key,e.target.value)}/></Field>)}</div>
      {(recoverableAdvance>0||Number(form.line.employee_advance_recovery)>0)&&<div className="space-y-2 rounded-lg border p-3">
        <p className="text-sm">{ui('Outstanding employee advances')}: <strong>{formatXAF(recoverableAdvance)}</strong></p>
        <Field label="Advance recovery on this payslip"><Input aria-label={ui('Advance recovery on this payslip')} type="number" min="0" max={editable?recoverableAdvance:undefined} step="0.01" value={form.values.employee_advance_recovery} onChange={e=>set('employee_advance_recovery',e.target.value)}/></Field>
        {advanceRecoveryInvalid&&<p role="alert" className="text-xs text-red-700">{ui('Recovery exceeds the employee advance balance.')}</p>}
      </div>}
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Statutory payable account"><select className={control} value={form.values.statutory_payable_account_id} onChange={e=>set('statutory_payable_account_id',e.target.value)}><option value="">{ui('Choose an account if applicable')}</option>{data.accounts.filter(a=>a.account_type==='liability' && a.account_number!=='4200').map(a=><option key={a.id} value={a.id}>{a.account_number} · {a.name}</option>)}</select></Field><Field label="Recovery / withholding account"><select className={control} value={form.values.other_deduction_account_id} onChange={e=>set('other_deduction_account_id',e.target.value)}><option value="">{ui('Choose an account if applicable')}</option>{data.accounts.filter(a=>a.account_number!=='4200').map(a=><option key={a.id} value={a.id}>{a.account_number} · {a.name}</option>)}</select></Field><Field label="Recovery / withholding basis"><select className={control} value={form.values.deduction_basis} onChange={e=>set('deduction_basis',e.target.value)}><option value="">{ui('None')}</option>{[...(form.line.deduction_basis==='advance_recovery'?[['advance_recovery','Documented advance recovery']]:[]),['loan_repayment','Documented loan repayment'],['court_order','Court order'],['other_statutory','Other statutory withholding']].map(([v,t])=><option key={v} value={v}>{ui(t)}</option>)}</select></Field></div>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Unpaid working days"><Input type="number" min="0" max="31" step="0.01" value={form.values.unpaid_days} onChange={e=>set('unpaid_days',e.target.value)}/></Field><Field label="Late minutes recorded"><Input type="number" min="0" step="1" value={form.values.late_minutes} onChange={e=>set('late_minutes',e.target.value)}/></Field><Field label="Attendance and notice review"><Textarea value={form.values.attendance_notes} onChange={e=>set('attendance_notes',e.target.value)}/></Field><Field label="Performance review"><Textarea value={form.values.performance_notes} onChange={e=>set('performance_notes',e.target.value)}/></Field><Field label="Review / adjustment reason"><Textarea value={form.values.adjustment_reason} onChange={e=>set('adjustment_reason',e.target.value)}/></Field><Field label="Contract / attendance / payroll evidence reference"><Input value={form.values.adjustment_reference} onChange={e=>set('adjustment_reference',e.target.value)}/></Field></div>
      <p className="text-xs leading-5 text-slate-600">{ui('Use documented contract corrections, agreed variable pay and validated unpaid working time. Disciplinary fines are excluded. Statutory amounts must come from the applicable payroll calculation.')}</p>
      <label className="flex gap-2 text-xs"><input type="checkbox" checked={form.values.statutory_reviewed} onChange={e=>set('statutory_reviewed',e.target.checked)}/>{ui('I checked the statutory amount and its basis, including zero when appropriate.')}</label>{Number(form.values.unpaid_time_amount)>0 && <label className="flex gap-2 text-xs"><input type="checkbox" checked={form.values.unpaid_time_eligible} onChange={e=>set('unpaid_time_eligible',e.target.checked)}/>{ui('This is validated unpaid working time; approved or protected leave is excluded.')}</label>}
      <div className="rounded-lg border p-3 text-sm">{preview?<>{ui('Earned gross')}: {formatXAF(preview.gross_pay)} · {ui('Deductions')}: {formatXAF(preview.total_deductions)} · <strong>{ui(netLabel)}: {formatXAF(preview.net_pay)}</strong></>:ui('Check the entered amounts.')}</div>{editable && <Button disabled={working || !preview || advanceRecoveryInvalid} onClick={()=>save({action:'reviewLine',runId:run.id,lineId:form.line.id,revision:form.revision,expectedEmployeeFingerprint:form.line.employee_current_fingerprint,changes:form.values},'Payslip reviewed and saved')}>{working?ui('Saving...'):ui('Save reviewed payslip')}</Button>}</fieldset>}
      {form?.kind==='return' && <div className="space-y-3"><Field label="Reason for correction"><Textarea value={form.reason} onChange={e=>setForm(f=>({...f,reason:e.target.value}))}/></Field><Button disabled={working} onClick={()=>save({action:'reject',runId:run.id,revision:form.revision,reason:form.reason},'Payroll returned for review')}>{ui('Return for review')}</Button></div>}
      {form?.kind==='approve' && <div className="space-y-4">{unmatchedWages?priorWagesNotice:canMatch&&<dl className="grid grid-cols-2 gap-3 rounded-lg bg-secondary p-3 text-sm"><div><dt>{ui('Earlier salary payments')}</dt><dd className="font-semibold">{formatXAF(priorWages.amount)}</dd></div><div><dt>{ui('Still payable')}</dt><dd className="font-semibold">{formatXAF(Number(run.total_net)-Number(priorWages.amount))}</dd></div></dl>}<p className="text-sm">{ui('Approve {0} reviewed payslips for {1} net payable?',data.lines.length,formatXAF(run.total_net))}</p><Field label="Payroll expense accrual date"><Input aria-label={ui('Payroll expense accrual date')} type="date" min={accrualMin} max={accrualMax||businessDate()} value={form.accrualDate} onChange={event=>setForm(current=>({...current,accrualDate:event.target.value}))}/></Field><p className="text-xs text-slate-600">{ui('Approval records salary expense in the payroll month. Unpaid net salaries are credited to Accrued Expenses → Accrued Salaries.')}</p><p className="text-xs text-slate-600">{ui('The Cashier can later pay individual employees in installments. Each payment reduces salary payable and treasury only; it does not record salary expense again.')}</p>{!accrualReady&&<p className="text-xs text-red-700">{ui('Choose an accrual date within this payroll month, no later than today.')}</p>}<Button disabled={approvalDisabled||!accrualReady} onClick={()=>save({action:'approve',runId:run.id,revision:form.revision,accrualDate:form.accrualDate,...(canMatch?{priorSalaryToken:priorWages.token,priorSalaryMatches:matches.map(row=>({...row,amount:Number(row.amount)}))}:{})},'Payroll approved and employee payables recorded')}>{working?ui('Saving...'):ui('Approve & record payables')}</Button></div>}
      {form?.kind==='pay' && <div className="space-y-4"><fieldset disabled={working||paymentUnresolved} className="space-y-4"><p className="text-sm">{ui('Approved net')}: {formatXAF(form.line.net_pay)} · {ui('Already paid')}: {formatXAF(form.line.amount_paid)} · <strong>{ui('Outstanding')}: {formatXAF(form.line.outstanding_amount)}</strong></p><div className="grid gap-3 sm:grid-cols-2"><Field label="Pay from"><select aria-label={ui('Salary treasury account')} className={control} value={form.accountId} onChange={e=>setSalaryField('accountId',e.target.value)}><option value="">{ui('Choose an available treasury account')}</option>{data.treasury_accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {formatXAF(a.balance)}</option>)}</select></Field><Field label="Amount to pay"><Input aria-label={ui('Salary payment amount')} type="number" min="0.01" step="0.01" max={form.line.outstanding_amount} value={form.amount} onChange={e=>setSalaryField('amount',e.target.value)}/></Field><Field label="Payment date"><Input aria-label={ui('Salary payment date')} type="date" max={businessDate()} min={form.paymentStart} value={form.date} onChange={e=>setSalaryField('date',e.target.value)}/></Field><Field label="Receipt / transfer reference"><Input aria-label={ui('Salary payment reference')} value={form.reference} maxLength={200} onChange={e=>setSalaryField('reference',e.target.value)}/></Field></div>{selectedAccount && <p className="text-xs text-slate-600">{ui('Available funds')}: {formatXAF(selectedAccount.balance)} <button type="button" className="ml-2 min-h-11 underline" onClick={()=>setSalaryField('amount',String(Math.max(0,Math.min(Number(selectedAccount.balance),form.line.outstanding_amount))))}>{ui('Use available amount')}</button></p>}<p className="text-xs text-slate-600">{ui('Enter only the amount actually paid now. The remaining salary stays payable to this employee for a later installment.')}</p></fieldset>
      {paymentReview?.valid&&<dl className="grid grid-cols-2 gap-3 rounded-xl border p-3 text-sm"><div><dt className="text-xs text-muted-foreground">{ui('Salary remaining after this payment')}</dt><dd className="mt-1 font-semibold">{formatXAF(paymentReview.remaining)}</dd></div><div><dt className="text-xs text-muted-foreground">{ui('Treasury balance after this payment')}</dt><dd className="mt-1 font-semibold">{formatXAF(paymentReview.treasuryAfter)}</dd></div></dl>}
      {!paymentUnresolved&&paymentReview?.error&&form.amount!==''&&<p className="text-xs text-red-700">{ui(paymentReview.error)}</p>}
      {paymentUnresolved&&<p className="text-xs text-slate-600">{ui('Retry to confirm the same salary installment. The employee, amount, date, account and reference stay fixed until its result is known.')}</p>}
      <Button disabled={working||!paymentUnresolved&&!paymentReview?.valid} onClick={()=>save(pendingSalary.current?.input||{action:'pay',lineId:form.line.id,amount:form.amount,date:form.date,accountId:form.accountId,reference:form.reference,requestKey:form.requestKey},'Salary payment recorded')}>{working?ui('Saving...'):ui(paymentUnresolved?'Retry salary payment':'Record salary payment')}</Button>
      </div>}
      {error && form && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">{uiMessage(error)}</p>}
    </DialogContent></Dialog>
  </div>;
}
