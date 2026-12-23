export const customerContactFields = {
  business_name: {autoComplete:'organization', maxLength:200},
  contact_person: {autoComplete:'name', maxLength:200},
  phone: {autoComplete:'tel', inputMode:'tel', maxLength:40},
  whatsapp: {inputMode:'tel', maxLength:40},
  email: {autoComplete:'email', inputMode:'email', maxLength:200},
  address: {autoComplete:'street-address', maxLength:500},
  town: {autoComplete:'address-level2', maxLength:200},
  neighbourhood: {autoComplete:'address-level3', maxLength:200},
};

export function customerInputIssue(form,{branch=false,phoneRequired=false,original}={}) {
  if (branch && !form.parent_id) return {field:'parent_id',message:'Choose the parent customer'};
  if (!form.business_name?.trim()) return {field:'business_name',message:'Business name is required'};
  const phone = form.phone?.trim() || '';
  if (!phone && phoneRequired) return {field:'phone',message:'Enter a valid contact phone number'};
  if (phone && phone!==original?.phone && phone.replace(/\D/g,'').replace(/^00/,'').length<7)
    return {field:'phone',message:'Enter a valid contact phone number'};
  const email = form.email?.trim();
  if (email && email!==original?.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return {field:'email',message:'Enter a valid customer email address'};
  if (form.credit_limit!=null && (!Number.isFinite(Number(form.credit_limit)) || form.credit_limit<0 || form.credit_limit>1e12))
    return {field:'credit_limit',message:'Enter a valid non-negative credit limit.'};
  if (form.payment_terms_days!=null && (!Number.isInteger(Number(form.payment_terms_days)) || form.payment_terms_days<0 || form.payment_terms_days>3650))
    return {field:'payment_terms_days',message:'Enter a whole number of days between 0 and 3,650.'};
  return null;
}

// An invalid optional field may be inside a closed contact or billing section.
export function focusCustomerInput(scope,field) {
  const input=scope?.querySelector('[name="'+field+'"]');
  if (!input) return;
  for(let group=input.parentElement;group;group=group.parentElement){
    if(group.tagName==='DETAILS')group.open=true;
    if(group===scope)break;
  }
  input.focus();
}
