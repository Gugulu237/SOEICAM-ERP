
/* localized-interface */
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React from "react";
import CommandSearch from "@/components/layout/CommandSearch";
import ProductionNotifications from "./ProductionNotifications";
import QuickActions from "@/components/layout/QuickActions";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { ROLE_LABELS } from "@/lib/permissions";
import { UserButton } from '@clerk/nextjs';
import { usesClerk } from '@/lib/auth-provider';
import NavigationHistory from './NavigationHistory';
import StaffRoleSwitcher from '@/components/employees/StaffRoleSwitcher';
import LanguageSelector from './LanguageSelector';
import { ui } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { UserRound } from 'lucide-react';

// App-wide top bar: global search, quick actions, current user.
export default function TopBar() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const { user, role, principalRole, roleLabel } = useCurrentUser();
  const workspaceRole = ['commercial','driver','hotesse'].includes(principalRole) ? principalRole : role;
  const workspaceLabels = {
    commercial: ui("My commercial workspace"),
    driver: ui("My delivery workspace"),
    cashier: ui("Cashier workspace"),
    production_manager: ui("Operations / Production workspace"),
    hotesse: ui("My customer visits"),
  };
  const clerk = usesClerk();

  return (
    <header data-erp-topbar className="sticky top-0 z-30 border-b border-border bg-white">
      <div data-topbar-row className="flex min-h-14 min-w-0 items-center gap-1 py-2 pl-14 pr-3 sm:gap-3 sm:pr-5 xl:px-8">
        <Link to="/" aria-label={ui("SOEICAM home")} className="sleek-brand sm:hidden"><img src="/brand/soeicam-logo.png" alt="SOEICAM" width="120" height="40" className="sleek-brand-logo" /></Link>
        {role && !workspaceLabels[workspaceRole] ? (
          <div className="min-w-0 shrink-0 sm:max-w-md sm:flex-1"><CommandSearch /></div>
        ) : (
          <div className="hidden min-w-0 max-w-md flex-1 sm:block">
            {role ? <span className="block truncate text-sm font-semibold text-slate-800">{workspaceLabels[workspaceRole]}</span> : <span className="text-sm text-slate-500">{ui("Loading workspace...")}</span>}
          </div>
        )}
        <LanguageSelector />
        <ProductionNotifications />
        <div className="hidden sm:block"><QuickActions /></div>
        <div className="hidden sm:block"><NavigationHistory /></div>
        {!clerk && <Link to="/profile" aria-label={ui('My profile')} title={ui('My profile')} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"><UserRound size={18}/></Link>}
        <div data-account-menu className={`${clerk ? 'flex' : 'hidden sm:flex'} shrink-0 items-center gap-2 sm:border-l sm:border-green-100 sm:pl-2`}>
          {clerk ? <UserButton /> : null}
          <div className="hidden max-w-36 leading-tight lg:block">
            <p className="truncate text-xs font-semibold text-slate-800">{user?.full_name || user?.email}</p>
            <p className="truncate text-[10px] text-slate-400 uppercase tracking-wide">{ui(roleLabel || ROLE_LABELS[role] || "")}</p>
          </div>
        </div>
      </div>
      <StaffRoleSwitcher />
    </header>
  );
}
