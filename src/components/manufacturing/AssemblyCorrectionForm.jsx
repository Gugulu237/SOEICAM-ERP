'use client';
import React,{useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {businessDate} from '@/lib/business-date';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {invokeFieldOps} from '@/lib/field-ops';
import {notifyItemCatalogue} from '@/lib/item-catalogue-sync';
import {ui,uiMessage} from '@/lib/i18n';

function quantitiesChanged(rows,original) {
  return rows.length!==original.length || rows.some(row=>!original.some(other=>other.product_id===row.product_id && Number(other.quantity)===Number(row.quantity)));
}

export default function AssemblyCorrectionForm({orderId,onCancel,onSaved}) {
  const [draft,setDraft]=useState(null),[reason,setReason]=useState(''),[error,setError]=useState('');
  const [saving,setSaving]=useState(false),[reload,setReload]=useState(0);
  const pending=useRef(false),key=useRef(null),original=useRef(null);
  useEffect(()=>{
    let active=true;
    setDraft(null);setError('');
    invokeFieldOps({action:'assemblyCorrectionWorkspace',orderId}).then(({data})=>{
      if(active){original.current=data;setDraft(data);}
    }).catch(failure=>{if(active)setError(failure.message);});
    return ()=>{active=false;};
  },[orderId,reload]);
  function editQuantity(group,id,value) {
    key.current=null;
    setDraft(current=>({...current,[group]:current[group].map(row=>row.product_id===id?{...row,quantity:value}:row)}));
  }
  const changedQuantities=draft&&(quantitiesChanged(draft.rows,original.current.rows)||quantitiesChanged(draft.actualMaterials,original.current.actualMaterials));
  const changed=draft&&(draft.production_date!==original.current.production_date||draft.batch_number!==original.current.batch_number||draft.notes!==original.current.notes||changedQuantities);
  const canSubmit=changed&&draft.batch_number?.trim()&&reason.trim()&&(!changedQuantities||!draft.actual_material_mode||draft.actualMaterials.length>0);
  async function submit(event) {
    event.preventDefault();
    if(pending.current||!canSubmit)return;
    pending.current=true;setSaving(true);setError('');
    key.current??=crypto.randomUUID();
    try {
      await invokeFieldOps({action:'correctAssemblyBuild',orderId,revision:draft.revision,requestKey:key.current,
        batchNumber:draft.batch_number,productionDate:draft.production_date,reason:reason.trim(),notes:draft.notes||'',
        rows:draft.rows.map(({product_id,quantity})=>({product_id,quantity:Number(quantity)})),
        actualMaterials:draft.actualMaterials.map(({product_id,quantity,unit})=>({product_id,quantity:Number(quantity),unit})),
      });
      notifyItemCatalogue();
      onSaved();
    } catch(failure) {setError(failure.message);}
    finally {pending.current=false;setSaving(false);}
  }
  return <form onSubmit={submit} className="space-y-4 rounded-xl border border-primary/30 bg-card p-4">
    <h2 className="font-semibold">{ui('Edit Batch')}</h2>
    {error&&<p role="alert" className="text-sm text-red-700">{uiMessage(error)} {!draft&&<button type="button" className="underline" onClick={()=>setReload(n=>n+1)}>{ui('Retry')}</button>}</p>}
    {!draft&&!error&&<p role="status">{ui('Loading assembly details...')}</p>}
    {draft&&<fieldset disabled={saving} className="space-y-4">
      <label className="block text-sm font-medium">{ui('Printed batch number')}
        <Input type="text" required maxLength={80} autoComplete="off" autoCapitalize="none" spellCheck={false}
          className="mt-1" value={draft.batch_number || ''} onChange={event=>{key.current=null;setDraft({...draft,batch_number:event.target.value});}}/>
      </label>
      <label className="block text-sm font-medium">{ui('Production date')}
        <Input type="date" required max={businessDate()} className="mt-1" value={draft.production_date || ''}
          onChange={event=>{key.current=null;setDraft({...draft,production_date:event.target.value});}}/>
      </label>
      {[['rows','Finished products'],['actualMaterials','Actual materials used']].map(([group,label])=><fieldset key={group} className="space-y-2"><legend className="mb-1 text-sm font-semibold">{ui(label)}</legend>
        {draft[group].map(row=><div key={row.product_id} className="flex flex-wrap items-center gap-2">
          <label className="grid flex-1 grid-cols-[1fr_6rem] items-center gap-3 text-sm"><span>{row.product_name} {row.unit&&'('+row.unit+')'}</span>
            <Input required type="number" min="0.001" step="any" value={row.quantity} onChange={event=>editQuantity(group,row.product_id,event.target.value)}/>
          </label>
          {group==='actualMaterials'&&<Button type="button" size="sm" variant="ghost" aria-label={ui('Remove {0}',row.product_name)} onClick={()=>{key.current=null;setDraft({...draft,actualMaterials:draft.actualMaterials.filter(m=>m.product_id!==row.product_id)});}}>{ui('Remove')}</Button>}
        </div>)}
        {group==='actualMaterials'&&draft.materialOptions?.some(m=>!draft.actualMaterials.some(r=>r.product_id===m.product_id))&&<select aria-label={ui('Add material')} className="h-10 w-full rounded-md border bg-background px-3 text-sm" value="" onChange={event=>{
          const option=draft.materialOptions.find(m=>m.product_id===event.target.value);
          if(option){key.current=null;setDraft({...draft,actualMaterials:[...draft.actualMaterials,{...option,quantity:''}]});}
        }}><option value="">{ui('Add material')}</option>{draft.materialOptions.filter(m=>!draft.actualMaterials.some(r=>r.product_id===m.product_id)).map(m=><option key={m.product_id} value={m.product_id}>{m.product_name} ({m.unit})</option>)}</select>}
      </fieldset>)}
      <label className="block text-sm font-medium">{ui('Build notes')}<Textarea className="mt-1" value={draft.notes || ''} maxLength={2000} onChange={event=>{key.current=null;setDraft({...draft,notes:event.target.value});}}/></label>
      <label className="block text-sm font-medium">{ui('Reason for correction')}<Textarea className="mt-1" required value={reason} maxLength={1000} onChange={event=>{key.current=null;setReason(event.target.value);}}/></label>
    </fieldset>}
    <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" disabled={saving} onClick={onCancel}>{ui('Cancel')}</Button>
      {draft&&<Button type="submit" disabled={saving||!canSubmit}>{ui(saving?'Saving...':'Save correction')}</Button>}
    </div>
  </form>;
}
