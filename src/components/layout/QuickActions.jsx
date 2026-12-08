
/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React from "react";
import { useNavigate } from "@/lib/router";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { canOpenFieldPath,hasRoleAccess } from "@/lib/permissions";
import { PURCHASE_ROLES } from '@/lib/purchase-workspace';
import { moduleForPath } from '@/server/domain/role-catalogue';
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Plus, Receipt, PackageCheck, Factory, Banknote, UserPlus, Truck, ShoppingCart } from "lucide-react";

const ACTIONS = [
  { get label(){return ui("Field Sale");}, path: "/commercial?section=pos&new=1", icon: Receipt, roles: ["admin", "commercial"] },
  { get label(){return ui("New Sales Order");}, path: "/sales/new", icon: Receipt, roles: ["admin", "employee"] },
  { get label(){return ui("New Purchase Order");}, path: "/purchases/new", icon: ShoppingCart, roles: PURCHASE_ROLES },
  { get label(){return ui("Receive Goods");}, path: "/purchases?section=receiving", icon: PackageCheck, roles: ["admin"] },
  { get label(){return ui("Build assemblies");}, path: "/manufacturing?section=build", icon: Factory, roles: ["admin", "production_manager"] },
  { get label(){return ui("Record Payment");}, path: "/accounting/payments/new", icon: Banknote, roles: ["admin", "cashier"] },
  { get label(){return ui("New Customer");}, path: "/customers/new", icon: UserPlus, roles: ["admin", "employee", "commercial"] },
  { get label(){return ui("Issue goods");}, path: "/inventory?issue=1", icon: Truck, roles: ["admin", "warehouse_manager"], modules: ["inventory", "distribution"] },
];

// Universal "+ New" menu — frequent actions from anywhere in the app.
export default function QuickActions() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const navigate = useNavigate();
  const { user,role,principalRole,employee,allowedModules } = useCurrentUser();
  const actions = ACTIONS.filter(a => {
    if(moduleForPath(a.path)==='purchases')return canOpenFieldPath(principalRole||role,a.path,allowedModules,employee);
    return (!user?.centralized_inventory?.enabled||a.path!=='/inventory?issue=1') && (role!=='admin'||a.path!=='/commercial?section=pos&new=1') && hasRoleAccess(role, a.roles) && (role === 'admin' || !allowedModules || (a.modules||[moduleForPath(a.path)]).every(module=>allowedModules.includes(module)));
  });

  if (!actions.length) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" aria-label={ui('New')} className="h-11 w-11 shrink-0 bg-primary p-0 font-semibold text-primary-foreground hover:bg-primary/90 sm:h-10 sm:w-auto sm:px-3">
          <Plus size={18} /><span className="hidden sm:inline">{ui(" New")}</span></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {actions.map(a => (
          <DropdownMenuItem key={a.path + a.label} onClick={() => navigate(a.path)} className="cursor-pointer">
            <a.icon size={16} className="mr-2 text-slate-500" /> {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
