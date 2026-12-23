
/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useState, useEffect } from "react";
import { useNavigate } from "@/lib/router";
import { erp } from "@/api/erpClient";
import { qualityPath } from '@/lib/quality-workspace';
import {customerInvoiceDetailPath} from '@/lib/customer-mobile-summary';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { TEMPLATE_MODULES } from '@/server/domain/role-catalogue';
import { permitsWorkspace } from '@/lib/workspace-navigation';
import { canReadManagementAccounting } from '@/lib/management-access';
import { canOpenFieldPath } from '@/lib/permissions';
import {
  CommandDialog, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem,
} from "@/components/ui/command";
import {
  UserCheck, Package, Boxes, Receipt, Factory, Truck, Users, ShoppingCart, Plus,
} from "lucide-react";

const COMMANDS = [
  { get label(){return ui("New Sales Order");}, path: "/sales/new" },
  { get label(){return ui("New Purchase Order");}, path: "/purchases/new" },
  { get label(){return ui("Build assemblies");}, path: "/manufacturing?section=build" },
  { get label(){return ui("Record Payment");}, path: "/accounting/payments/new" },
  { get label(){return ui("New Customer");}, path: "/customers/new" },
];

// Global command search — Ctrl/⌘+K anywhere. Searches customers, products,
// batches, orders, vehicles, suppliers, plus quick commands.
export default function CommandSearchDialog({open,onOpenChange:setOpen}) {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const [result, setResult] = useState(null);
  const [query,setQuery] = useState('');
  const [requested,setRequested] = useState(false);
  const navigate = useNavigate();
  const { user, role, principalRole, employee, allowedModules } = useCurrentUser();
  const principal=principalRole||role;
  const modules=allowedModules || (principal==='admin' ? null : TEMPLATE_MODULES[principal] || []);
  const scope=JSON.stringify([user?.id,principal,employee?.id,modules,employee?.full_access_modules]);
  const data=result?.scope===scope ? result : null;
  const permits = path => canOpenFieldPath(principal,path,allowedModules,employee) && permitsWorkspace(path,modules);
  const purchaseAdmin=principal==='admin' && permits('/purchases');

  useEffect(() => {
    if (!open || !requested) return;
    let active = true;
    Promise.all([
      permits('/customers') ? erp.entities.Customer.list("-updated_date", 200) : [],
      permits('/inventory') ? erp.entities.Product.filter({ is_active: true }, "-updated_date", 200) : [],
      permits('/quality') ? erp.entities.StockBalance.filter({}, "-updated_date", 300) : [],
      permits('/sales') ? erp.entities.SalesOrder.list("-updated_date", 100) : [],
      permits('/manufacturing') ? erp.entities.ProductionOrder.list("-updated_date", 100) : [],
      permits('/distribution') ? erp.entities.Vehicle.list("-updated_date", 50) : [],
      purchaseAdmin ? erp.entities.Supplier.list("-updated_date", 100) : [],
      purchaseAdmin ? erp.entities.PurchaseOrder.list("-updated_date", 100) : [],
      permits('/accounting/receivables') ? erp.entities.Invoice.list("-updated_date", 100) : [],
    ].map(promise => Promise.resolve(promise).catch(() => []))).then(([customers, products, balances, salesOrders, prodOrders, vehicles, suppliers, pos, invoices]) => {
      if (!active) return;
      const batches = [...new Map(
        balances.filter(b => b.lot_number).map(b => [b.product_id+':'+b.lot_number, b])
      ).values()];
      const listed=customers.filter(customer=>!customer.customer_removed_at);
      const names=new Map(listed.map(customer=>[customer.id,customer.business_name]));
      setResult({ scope, customers: listed.map(customer=>({...customer,parentLabel:names.get(customer.parent_id)||customer.parent_name})), products, batches, salesOrders, prodOrders, vehicles, suppliers, pos, invoices });
    });
    return () => { active = false; };
  }, [open, requested, scope, purchaseAdmin]);

  function go(path) {
    if(path===window.location.pathname+window.location.search){setOpen(false);return;}
    navigate(path,{replaceOverlay:true});
  }

  return (
    <>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput value={query} onValueChange={value=>{setQuery(value);if(value.trim())setRequested(true);}} placeholder={ui("Search customers, batches, products, orders…")} />
        <CommandList className="max-h-[min(420px,calc(100dvh_-_80px))]">
          <CommandEmpty>{requested && !data ? ui("Loading…") : ui("No results found.")}</CommandEmpty>
          <CommandGroup heading={ui('Workspaces')}>
            {permits('/customers')&&<CommandItem value={ui('Customer directory')} onSelect={()=>go('/customers?view=list')}><UserCheck/>{ui('Customer directory')}</CommandItem>}
            {permits('/accounting')&&(canReadManagementAccounting(principalRole||role,employee||{})||employee?.full_access_modules?.includes('accounting'))&&<CommandItem value={ui('Journal Entries')} onSelect={()=>go('/accounting?tab=journals')}><Receipt/>{ui('Journal Entries')}</CommandItem>}
          </CommandGroup>

          <CommandGroup heading={ui("Quick Actions")}>
            {COMMANDS.filter(c => permits(c.path)).map(c => (
              <CommandItem key={c.path} value={`command ${c.label}`} onSelect={() => go(c.path)}>
                <Plus className="text-slate-400" /> {c.label}
              </CommandItem>
            ))}
          </CommandGroup>

          {query.trim() && data && (
            <>
              <CommandGroup heading={ui("Batches")}>
                {data.batches.map(b => (
                  <CommandItem key={b.product_id+':'+b.lot_number} value={`batch ${b.lot_number} ${b.product_name}`} onSelect={() => go(qualityPath('traceability',{batch:b.lot_number,product:b.product_id}))}>
                    <Boxes className="text-indigo-500" />
                    <span>{b.lot_number}</span>
                    <span className="text-xs text-slate-400 truncate">{b.product_name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandGroup heading={ui("Customers")}>
                {data.customers.map(c => (
                  <CommandItem key={c.id} value={`customer ${c.parentLabel||''} ${c.business_name} ${c.customer_number||''} ${c.neighbourhood||''} ${c.town||''} ${c.id}`} onSelect={() => go('/customers?view=list&customer='+encodeURIComponent(c.id))}>
                    <UserCheck className="text-teal-500" /> <span>{[c.parentLabel,c.business_name].filter(Boolean).join(' / ')}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandGroup heading={ui("Products")}>
                {data.products.map(p => (
                  <CommandItem key={p.id} value={`product ${p.name} ${p.sku}`} onSelect={() => go(`/inventory/products/${p.id}`)}>
                    <Package className="text-sky-500" />
                    <span>{p.name}</span>
                    <span className="text-xs text-slate-400">{p.sku}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandGroup heading={ui("Sales Orders")}>
                {data.salesOrders.map(o => (
                  <CommandItem key={o.id} value={`sales order ${o.order_number || ""} ${o.customer_name || ""}`} onSelect={() => go(`/sales/${o.id}`)}>
                    <Receipt className="text-green-500" />
                    <span>{o.order_number || ui("Order")}</span>
                    <span className="text-xs text-slate-400 truncate">{o.customer_name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandGroup heading={ui("Production Orders")}>
                {data.prodOrders.map(o => (
                  <CommandItem key={o.id} value={`production ${o.order_number || ""} ${o.product_name || ""} ${o.lot_number || ""}`} onSelect={() => go(`/manufacturing/${o.id}`)}>
                    <Factory className="text-blue-500" />
                    <span>{o.order_number || ui("Production")}</span>
                    <span className="text-xs text-slate-400 truncate">{o.product_name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
              {purchaseAdmin && <CommandGroup heading={ui("Purchase Orders")}>
                {data.pos.map(o => (
                  <CommandItem key={o.id} value={`purchase ${o.po_number || ""} ${o.supplier_name || ""}`} onSelect={() => go(`/purchases/${o.id}`)}>
                    <ShoppingCart className="text-sky-500" />
                    <span>{o.po_number || ui("PO")}</span>
                    <span className="text-xs text-slate-400 truncate">{o.supplier_name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>}
              <CommandGroup heading={ui("Invoices")}>
                {data.invoices.map(i => {
                  const detail = customerInvoiceDetailPath(i.customer_id,i);
                  const target = detail && permits(detail) ? detail : '/accounting/receivables';
                  return <CommandItem key={i.id} value={`invoice ${i.invoice_number || ""} ${i.customer_name || ""}`} onSelect={() => go(target)}>
                    <Receipt className="text-cyan-600" />
                    <span>{i.invoice_number || ui("Invoice")}</span>
                    <span className="text-xs text-slate-400 truncate">{i.customer_name}</span>
                  </CommandItem>
                })}
              </CommandGroup>
              <CommandGroup heading={ui("Vehicles")}>
                {data.vehicles.map(v => (
                  <CommandItem key={v.id} value={`vehicle truck ${v.name || v.plate_number || ""}`} onSelect={() => go("/distribution")}>
                    <Truck className="text-blue-500" /> {v.name || v.plate_number}
                  </CommandItem>
                ))}
              </CommandGroup>
              {purchaseAdmin && <CommandGroup heading={ui("Suppliers")}>
                {data.suppliers.map(s => (
                  <CommandItem key={s.id} value={`supplier ${s.name}`} onSelect={() => go('/purchases?section=suppliers&supplier='+encodeURIComponent(s.id))}>
                    <Users className="text-slate-500" /> {s.name}
                  </CommandItem>
                ))}
              </CommandGroup>}
            </>
          )}
        </CommandList>
      </CommandDialog>
    </>
  );
}

