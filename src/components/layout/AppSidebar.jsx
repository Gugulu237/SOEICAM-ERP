
/* localized-interface */
import { ui } from '@/lib/i18n';
import { useLocaleRender as useInterfaceLanguage } from '@/lib/localization';
import React, { useEffect, useRef, useState } from "react";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Link, useLocation } from "@/lib/router";
import {
  LayoutDashboard, BookOpen, ShoppingCart, Users, Package, Factory,
  Receipt, UserCheck, Truck, Wallet, BarChart3,
  Settings, ChevronLeft, ChevronRight, LogOut, Menu, Banknote,
  ShoppingBag, Loader2, MoreHorizontal, Search
} from "lucide-react";
import { useAuth } from "@/lib/AuthContext";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { hasRoleAccess } from "@/lib/permissions";
import { INVENTORY_PATH, INVENTORY_ROLES, isInventoryPath } from "@/lib/inventory-navigation";
import { QUALITY_ROLES, isQualityPath } from '@/lib/quality-workspace';
import { PURCHASE_ROLES,canRecordPurchaseOrders } from '@/lib/purchase-workspace';
import { permitsWorkspace,workspacePath,hasWorkspaceGrant } from '@/lib/workspace-navigation';
import {canReadManagementAccounting} from '@/lib/management-access';
import {InstallAppButton} from '@/components/pwa/PwaProvider';
import {mobileNavigationItems,groupNavigationItems,navigationGroup} from '@/lib/ui-navigation';

const navItems = [
  { get label(){return ui("Home");}, icon: LayoutDashboard, path: "/", roles: null },
  { get label(){return ui("Employee Dashboard");}, icon: Users, path: "/team-workspaces", roles: ["admin","cashier"] },
  { get label(){return ui("Supply Chain Dashboard");}, icon: Truck, path: "/supply-chain", roles: ["warehouse_manager"], assignedRole: "supply_chain_manager" },
  { get label(){return ui("Commercial Dashboard");}, icon: ShoppingBag, path: "/commercial", roles: ["commercial"], personalCommercial: true, children: [
    { get label(){return ui("Record sale");}, path: "/commercial?section=pos&new=1", roles: ["commercial"] },
  ] },
  { get label(){return ui("Expenses");}, icon: Wallet, path: "/expenses", roles: ["admin", "cashier", "production_manager", "procurement", "warehouse_manager", "employee"] },
  { get label(){return ui("Accounting");}, icon: BookOpen, path: "/accounting", roles: ["admin","production_manager","warehouse_manager"] },
  { get label(){return ui("Purchases");}, icon: ShoppingCart, path: "/purchases", roles: PURCHASE_ROLES },
  { get label(){return ui("Inventory");}, icon: Package, path: INVENTORY_PATH, roles: INVENTORY_ROLES },
  { get label(){return ui("Manufacturing");}, icon: Factory, path: "/manufacturing", roles: QUALITY_ROLES },
  { get label(){return ui("Sales");}, icon: Receipt, path: "/sales", roles: ["admin", "employee", "hotesse", "production_manager","warehouse_manager"] },
  { get label(){return ui("Customers");}, icon: UserCheck, path: "/customers", roles: ["admin", "employee", "commercial"] },
  { get label(){return ui("Distribution");}, icon: Truck, path: "/distribution", roles: ["admin", "employee", "warehouse_manager", "production_manager", "driver"] },
  { get label(){return ui("Cashier");}, icon: Banknote, path: "/cashier", roles: ["admin", "cashier", "production_manager"] },
  { get label(){return ui('Sales reports');}, icon: BarChart3, path: '/sales-reports', roles: null, requiresGrant:'sales_reports' },
  { get label(){return ui("Reports");}, icon: BarChart3, path: "/reports", roles: ["admin"] },
  { get label(){return ui("Administration");}, icon: Settings, path: "/admin", roles: ["admin"] },
];

export default function AppSidebar() {
  const interfaceLanguage = useInterfaceLanguage(); void interfaceLanguage;

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuSearch,setMenuSearch] = useState('');
  const [pendingHref,setPendingHref] = useState('');
  const mobileTrigger = useRef(null);
  useEffect(()=>{try{setCollapsed(window.localStorage.getItem('soeicam:sidebar-collapsed')==='1');}catch{/* Optional preference storage. */}},[]);
  const toggleCollapsed=()=>setCollapsed(previous=>{const next=!previous;try{window.localStorage.setItem('soeicam:sidebar-collapsed',next?'1':'0');}catch{/* Keep navigation usable without storage. */}return next;});
  const location = useLocation();
  const { user, role, principalRole, assignedRole, employee, allowedModules } = useCurrentUser();
  const { logout } = useAuth();

  const openMobileMenu = event => {
    mobileTrigger.current = event?.currentTarget || null;
    setMenuSearch('');
    setMobileOpen(true);
  };

  useEffect(()=>{if(typeof window==='undefined')return;const open=()=>setMobileOpen(true);window.addEventListener('soeicam:open-navigation',open);return()=>window.removeEventListener('soeicam:open-navigation',open);},[]);

  // Keep the drawer's Back entry until Next commits the selected route. Closing
  // it on click rewinds history while a slower page is still loading and cancels
  // that transition. Replacing the drawer entry leaves one Back step to this page.
  useEffect(()=>{setMobileOpen(false);setPendingHref('');setMenuSearch('');},[location.pathname,location.search]);
  const onMenuLinkClick=event=>{
    if(!mobileOpen || event.defaultPrevented || event.button!==0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)return;
    const href=event.currentTarget.getAttribute('href');
    if(href===location.pathname+location.search+location.hash){setMobileOpen(false);setPendingHref('');}
    else setPendingHref(href);
  };

  const targetPath=(path,mobile=false)=>{
    if (mobile && path === '/customers') return '/customers?view=list';
    return role==='hotesse'&&path==='/sales'?'/outlet-reports':role==='cashier'&&path==='/team-workspaces'?'/team-workspaces?section=payroll':workspacePath(path,allowedModules);
  };
  const permits = path => (path!=='/purchases'||canRecordPurchaseOrders(principalRole||role,employee))&&permitsWorkspace(targetPath(path),allowedModules);
  const visibleItems = navItems.filter(item => (!user?.centralized_inventory?.enabled || item.path!=='/distribution') && (!item.personalCommercial || role === 'commercial' || (principalRole||role)!=='admin'&&allowedModules?.includes('commercial')) && (!item.requiresGrant || role==='admin' || allowedModules?.includes(item.requiresGrant)) && (hasRoleAccess(role, item.roles) || hasWorkspaceGrant(role,targetPath(item.path),allowedModules)) && (!item.assignedRole || item.assignedRole === assignedRole) && permits(item.path));

  const isActive = (path) => {
    if (path === "/") return location.pathname === "/";
    if (path.includes('?')) { const [pathname,query]=path.split('?'); const selected=new URLSearchParams(location.search); return location.pathname === pathname && [...new URLSearchParams(query)].every(([key,value])=>selected.get(key)===value); }
    if (path === INVENTORY_PATH) return isInventoryPath(location.pathname);
    if (path === '/commercial') return ['/commercial', '/commercial-performance', '/field-sales'].some(root => location.pathname === root || location.pathname.startsWith(root + '/'));
    if (path === '/manufacturing') return location.pathname.startsWith('/manufacturing') || isQualityPath(location.pathname);
    if (path === '/sales') return location.pathname === '/sales' || location.pathname.startsWith('/sales/') || location.pathname === '/outlet-reports';
    if (path === '/reports') return location.pathname.startsWith('/reports') || location.pathname === '/cockpit';
    if (path === '/customers') return location.pathname.startsWith('/customers') || location.pathname === '/field-customers';
    if (path === '/purchases') return location.pathname.startsWith('/purchases') || location.pathname === '/suppliers';
    if (path === '/distribution') return location.pathname.startsWith('/distribution') || location.pathname === '/driver';
    if (path === '/cashier') return location.pathname.startsWith('/cashier') || location.pathname === '/cash-handovers';
    if (path === '/team-workspaces') return location.pathname.startsWith('/team-workspaces') || location.pathname.startsWith('/employees');
    return location.pathname.startsWith(path);
  };

  const mobileTabs = mobileNavigationItems(role,visibleItems);
  const moreIsCurrent = !mobileOpen && !mobileTabs.some(item => isActive(item.path));
  const showJournalShortcut = permits('/accounting?tab=journals') && (canReadManagementAccounting(principalRole||role,employee||{}) || employee?.full_access_modules?.includes('accounting'));
  const groupedItems = groupNavigationItems(visibleItems.map(item => item.path==='/accounting' && showJournalShortcut
    ? {...item, children:[{label:ui('Journal Entries'),path:'/accounting?tab=journals',roles:item.roles}]} : item));
  const mobilePath = path => {
    const target=targetPath(path,true);
    return target === '/sales' ? '/sales?tab=all' : target === INVENTORY_PATH ? '/inventory?section=items&filter=finished&area=all' : target;
  };
  const sidebar = (mobile=false) => {
    const compact=collapsed&&!mobile;
    const searchable=!compact && groupedItems.length>=6;
    const words=searchable ? menuSearch.trim().normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase().split(/\s+/).filter(Boolean) : [];
    const visibleChildren=item=>(item.children||[]).filter(child=>child.path!==targetPath(item.path)
      && (hasRoleAccess(role,child.roles)||hasWorkspaceGrant(role,child.path,allowedModules,employee)) && permits(child.path));
    const menuItems=words.length ? groupedItems.filter(item=>{
      const childLabels=visibleChildren(item).map(child=>child.label);
      const label=[item.label,...childLabels,ui(navigationGroup(item.path))].join(' ').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase();
      return words.every(word=>label.includes(word));
    }) : groupedItems;
    return (
    <div className={`flex h-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-all duration-200 ${mobile ? "w-full" : compact ? "w-16" : "w-60"}`}>
      <div className={`flex shrink-0 items-center gap-2 border-b border-sidebar-border bg-sidebar ${mobile ? 'min-h-14 px-4 pr-16' : compact ? 'min-h-20 justify-center px-2 py-4' : 'min-h-20 justify-between px-3 py-3'}`}>
        {mobile ? <SheetTitle>{ui('Navigation')}</SheetTitle> : compact ? <Link to="/" replaceOverlay={mobile&&mobileOpen} onClick={onMenuLinkClick} aria-label={ui("SOEICAM home")} className="flex h-10 w-10 items-center justify-center rounded-lg"><img src="/brand/soeicam-logo.png" alt="SOEICAM" width="40" height="32" className="h-8 w-10 object-contain"/></Link> :
          <Link to="/" replaceOverlay={mobile&&mobileOpen} onClick={onMenuLinkClick} aria-label={ui("SOEICAM home")} className="block min-w-0 rounded-xl p-1.5"><img src="/brand/soeicam-logo.png" alt={ui("SOEICAM")} className="block h-auto w-[162px]" /></Link>}
        <button aria-label={compact ? ui("Expand navigation") : ui("Collapse navigation")} onClick={toggleCollapsed} className="hidden min-h-11 min-w-11 items-center justify-center rounded-lg text-primary hover:bg-sidebar-accent xl:flex">
          {compact ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>
      {searchable&&<label className="relative mx-3 mt-3 block">
        <Search aria-hidden="true" size={16} className="pointer-events-none absolute left-3 top-3.5 text-muted-foreground"/>
        <input type="search" value={menuSearch} onChange={event=>setMenuSearch(event.target.value)}
          placeholder={ui('Find a section')} aria-label={ui('Find a section')} className="h-11 w-full rounded-lg border bg-background pl-9 pr-2 text-sm"/>
      </label>}
      {mobile&&pendingHref&&<p role="status" className="flex items-center gap-2 border-b px-4 py-2 text-sm text-green-800"><Loader2 size={16} className="animate-spin"/>{ui('Opening section...')}</p>}
      <nav aria-label={ui('Workspaces')} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain py-2">
        {!menuItems.length&&<p role="status" className="px-4 py-2 text-sm text-muted-foreground">{ui('No matching sections.')}</p>}
        {menuItems.map((item,index) => (
          <React.Fragment key={item.path}>
          {!compact&&(index===0||navigationGroup(menuItems[index-1].path)!==navigationGroup(item.path))&&<p className="erp-nav-group">{ui(navigationGroup(item.path))}</p>}
          {
          <Link
            key={item.path}
            to={targetPath(item.path,mobile)}
            title={compact?item.label:undefined}
            aria-label={compact?item.label:undefined}
            resume={!['/', '/purchases', '/sales', '/cashier', '/customers', '/distribution', '/inventory'].includes(item.path) && !item.path.includes('?')}
            replaceOverlay={mobile&&mobileOpen} onClick={onMenuLinkClick}
            aria-current={isActive(item.path) ? 'page' : undefined}
            className={`mx-2 flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
              isActive(item.path)
                ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-sm"
                : "text-slate-700 hover:bg-sidebar-accent hover:text-primary"
            } ${compact ? "justify-center px-2" : ""}`}
          >
            <item.icon size={18} className="shrink-0" />
            {!compact && <span>{item.label}</span>}
          </Link>
          }
          {visibleChildren(item).map(child => <Link key={child.path} to={child.path} title={compact?child.label:undefined} aria-label={compact?child.label:undefined} aria-current={isActive(child.path) ? 'page' : undefined} replaceOverlay={mobile&&mobileOpen} onClick={onMenuLinkClick} className={'mx-2 flex min-h-10 items-center rounded-lg py-2 text-sm font-medium ' + (compact ? 'justify-center px-2' : 'gap-2 pl-10 pr-3') + (isActive(child.path) ? ' bg-sidebar-primary text-sidebar-primary-foreground shadow-sm' : ' text-slate-600 hover:bg-sidebar-accent hover:text-primary')}><Receipt size={15} />{!compact && child.label}</Link>)}
          </React.Fragment>
        ))}
      </nav>
      <div className="border-t border-sidebar-border p-3">
        <InstallAppButton compact={compact}/>
        <Link to="/profile" aria-label={ui('My profile')} title={ui('My profile')} aria-current={isActive('/profile') ? 'page' : undefined} replaceOverlay={mobile&&mobileOpen} onClick={onMenuLinkClick} className={`mb-1 flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm text-slate-600 hover:bg-sidebar-accent hover:text-primary ${compact ? 'justify-center' : ''}`}><Settings size={18}/>{!compact && <span>{ui('My profile')}</span>}</Link>
        <button
          aria-label={ui("Sign Out")} onClick={() => logout()}
          className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm text-slate-600 hover:bg-sidebar-accent hover:text-primary ${compact ? "justify-center" : ""}`}
        >
          <LogOut size={18} />
          {!compact && <span>{ui("Sign Out")}</span>}
        </button>
      </div>
    </div>
  ); };

  return (
    <>
      <button type="button" aria-label={ui("Open navigation")} aria-haspopup="dialog" aria-expanded={mobileOpen} aria-controls="mobile-navigation" onClick={openMobileMenu} className="fixed left-2 top-2 z-40 hidden sm:flex h-10 w-10 items-center justify-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground shadow-sm xl:hidden"><Menu size={21}/></button>
      <nav aria-label={ui('Navigation')} className="sleek-bottom-nav sm:hidden">
        {mobileTabs.map(item => <Link key={item.path} to={mobilePath(item.path)} resume={item.path !== '/customers'} replaceOverlay={mobileOpen} onClick={onMenuLinkClick} aria-current={!mobileOpen && isActive(item.path) ? 'page' : undefined} className="sleek-bottom-item"><item.icon size={23} strokeWidth={1.7}/><span>{item.path===INVENTORY_PATH?ui('Stock'):item.path==='/commercial'?ui('Sales'):role==='cashier'&&item.path==='/team-workspaces'?ui('Payroll'):role==='hotesse'&&item.path==='/sales'?ui('Reports'):item.path==='/manufacturing'?ui('Production'):item.path==='/sales-reports'?ui('Reports'):item.label}</span></Link>)}
        <button type="button" data-current-section={moreIsCurrent || undefined} aria-current={moreIsCurrent ? 'location' : undefined} aria-haspopup="dialog" aria-expanded={mobileOpen} aria-controls="mobile-navigation" onClick={openMobileMenu} className="sleek-bottom-item"><MoreHorizontal size={23}/><span>{ui('More')}</span></button>
      </nav>
      <Sheet open={mobileOpen} onOpenChange={open=>{setMobileOpen(open);if(!open)setPendingHref('');}}><SheetContent id="mobile-navigation" side="left" onCloseAutoFocus={event=>{if(mobileTrigger.current?.isConnected){event.preventDefault();mobileTrigger.current.focus({preventScroll:true});}}} className="w-[min(20rem,88vw)] border-0 p-0 [&>button]:right-2 [&>button]:top-1.5 [&>button]:flex [&>button]:h-11 [&>button]:w-11 [&>button]:items-center [&>button]:justify-center"><SheetDescription className="sr-only">{ui('Choose a workspace')}</SheetDescription>{sidebar(true)}</SheetContent></Sheet>
      <div className="sticky top-0 hidden h-dvh xl:block">{sidebar()}</div>
    </>
  );
}
