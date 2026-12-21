import {readRecords} from './commercial-workspace.js';

const asUnits = value => Math.round(Number(value) * 1000);
const centsAtPrice = (units,price) => Math.round((units / 1000) * Number(price || 0) * 100);
const invalid = () => Error('Review the reported units and prices before confirming daily sales.');

export function outletSalesAllocation(lines,closer,retailSales){
  // Preserve each employee's intraday units. The person closing the point reports
  // any additional sales. Allocate each product's rounded value exactly once.
  if(!closer.id || !Array.isArray(lines) || !lines.length)throw invalid();
  const totals=new Map(), reportsByProduct=new Map();
  const products=new Set();
  const names=new Map([[closer.id,closer.full_name]]);
  for(const report of retailSales){
    if(!report.employee_id)throw invalid();
    names.set(report.employee_id,report.employee_name);
    for(const line of report.lines||[]){
      const units=asUnits(line.sold_quantity);
      if(!Number.isSafeInteger(units)||units<=0)throw invalid();
      const reporters=reportsByProduct.get(line.product_id)||new Map();
      reporters.set(report.employee_id,(reporters.get(report.employee_id)||0)+units);
      reportsByProduct.set(line.product_id,reporters);
    }
  }
  const credit=(id,cents)=>totals.set(id,(totals.get(id)||0)+cents);
  for(const line of lines){
    if(!line.product_id || products.has(line.product_id))throw invalid();
    products.add(line.product_id);
    const units=asUnits(line.sold_quantity),price=line.observed_price;
    const value=centsAtPrice(units,price);
    if(!Number.isSafeInteger(value)||value<0||!Number.isSafeInteger(units)||units<0||(units>0&&!(Number(price)>0)))throw invalid();
    const reporters=reportsByProduct.get(line.product_id)||new Map();
    if([...reporters.values()].reduce((sum,quantity)=>sum+quantity,0)>units)throw invalid();
    let attributed=0;
    for(const [id,quantity] of [...reporters].sort(([a],[b])=>a.localeCompare(b))){
      if(id===closer.id)continue;
      const before=centsAtPrice(attributed,price);
      attributed+=quantity;
      credit(id,centsAtPrice(attributed,price)-before);
    }
    reportsByProduct.delete(line.product_id);
    if(units>attributed)credit(closer.id,value-centsAtPrice(attributed,price));
  }
  if(reportsByProduct.size)throw invalid();
  if(!totals.size)credit(closer.id,0);
  const allocations=[...totals].map(([employee_id,cents])=>({employee_id,employee_name:names.get(employee_id)||'',sales_total:cents/100}));
  return {commission_allocations:allocations,commission_employee_ids:allocations.map(row=>row.employee_id)};
}

export async function reviewDailySales(svc,report,missingPrices=[]){
  if(!Array.isArray(missingPrices) || !Array.isArray(report.lines) || !report.lines.length)throw invalid();
  if(!report.employee_id)throw invalid();
  const prices=new Map(missingPrices.map(p=>[p?.product_id,p?.price]));
  if(prices.size!==missingPrices.length)throw invalid();
  const lines=report.lines.map(line=>{
    if(!line.product_id || typeof line.sold_quantity!=='number' || !Number.isFinite(line.sold_quantity))throw invalid();
    let price=line.observed_price;
    if(Number(line.sold_quantity)>0 && !(Number(price)>0)){
      price=prices.get(line.product_id);
      if(!['number','string'].includes(typeof price)||!(Number(price)>0)||!Number.isFinite(Number(price))||Number(price)>1e9)throw Error('Enter the retail price for every product sold.');
      price=Number(price);
      prices.delete(line.product_id);
    }
    const quantity=Number(line.sold_quantity),cents=centsAtPrice(asUnits(quantity),price);
    if(!Number.isSafeInteger(cents)||!Number.isFinite(quantity)||quantity<0||cents<0)throw invalid();
    return {...line,observed_price:price??null,sales_value:cents/100};
  });
  if(prices.size)throw invalid();
  const salesCents=lines.reduce((sum,line)=>sum+Math.round(line.sales_value*100),0);
  if(!Number.isSafeInteger(salesCents))throw invalid();
  const retail=await readRecords(svc.entities.OutletVisit,{location_id:report.location_id,visit_date:report.visit_date,report_type:'retail_sale'});
  return {lines,sales_total:salesCents/100,...outletSalesAllocation(lines,{id:report.employee_id,full_name:report.employee_name},retail)};
}
