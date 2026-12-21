export function outletName(row){
  return [...new Set([row?.parent_customer_name,row?.customer_name,row?.name||row?.location_name].filter(Boolean))].join(' / ');
}

export function reportStatusLabel(status){
  return {draft:'Draft',submitted:'Awaiting sales confirmation',returned:'Returned for correction',reviewed:'Confirmed daily sales'}[status]||status;
}
