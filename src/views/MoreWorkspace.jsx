'use client';
import React,{useState} from 'react';
import {Search,ChevronRight,LogOut} from 'lucide-react';
import {Link} from '@/lib/router';
import {useAuth} from '@/lib/AuthContext';
import {useCurrentUser} from '@/hooks/useCurrentUser';
import {useLocaleRender} from '@/lib/localization';
import {modulesForRole} from '@/lib/appModules';
import {ui} from '@/lib/i18n';
import MyProfile from './MyProfile';
import DeviceNotificationSettings from '@/components/pwa/DeviceNotificationSettings';
import LanguageSelector from '@/components/layout/LanguageSelector';
import MoreRoleAccess from '@/components/employees/MoreRoleAccess';

function SettingsSection({title,children}){
  const [visited,setVisited]=useState(false);
  return <details className="border-b last:border-0" onToggle={event=>{if(event.currentTarget.open)setVisited(true);}}>
    <summary className="min-h-12 cursor-pointer px-3 py-3 text-sm font-semibold">{title}</summary>
    {visited&&<div className="space-y-3 px-3 pb-3">{children}</div>}
  </details>;
}

function searchText(value){
  return value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
}

export default function MoreWorkspace(){
  useLocaleRender();
  const {logout}=useAuth(),{user,employee,role,roleLabel,principalRole,allowedModules}=useCurrentUser();
  const [query,setQuery]=useState('');
  const name=employee?.full_name||user?.full_name||user?.email||ui('My profile');
  const modules=modulesForRole(role,allowedModules,employee,principalRole||role).filter(m=>!user?.centralized_inventory?.enabled||!['distribution','driver'].includes(m.key));
  const term=searchText(query);
  const matches=modules.filter(module=>searchText(module.label).includes(term));
  return <div data-sleek-screen="more" className="mx-auto max-w-3xl space-y-4">
    <h1 className="text-2xl font-bold">{ui('More')}</h1>
    <section aria-label={ui('Modules')} className="space-y-2">
      <label className="relative block">
        <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 text-muted-foreground"/>
        <input type="search" value={query} onChange={event=>setQuery(event.target.value)} aria-label={ui('Find a section')} placeholder={ui('Find a section')} className="min-h-12 w-full rounded-xl border bg-white pl-10 pr-3 text-base"/>
      </label>
      <nav aria-label={ui('Modules')} className="grid grid-cols-2 gap-2">
        {matches.map(({key,label,path,icon:Icon})=><Link key={key} to={path} className="flex min-h-12 min-w-0 items-center gap-2 rounded-xl border bg-white px-2.5 py-2 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-primary">
          <Icon size={18} aria-hidden="true" className="shrink-0 text-primary"/><span className="min-w-0 flex-1 break-words">{label}</span><ChevronRight size={15} aria-hidden="true" className="hidden shrink-0 text-muted-foreground sm:block"/>
        </Link>)}
      </nav>
      {!matches.length&&<p role="status" className="py-2 text-sm text-muted-foreground">{ui('No matching sections.')}</p>}
    </section>
    <div className="rounded-xl border bg-white">
      <SettingsSection title={ui('My profile')}><MyProfile embedded identity={{name,role:ui(roleLabel||'Employee')}}/></SettingsSection>
      <SettingsSection title={ui('Preferences')}>
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-semibold">{ui('Language')}</span><LanguageSelector id="more-language" segmented/></div>
        <DeviceNotificationSettings/>
      </SettingsSection>
      {(principalRole||role)==='admin'&&<SettingsSection title={ui('Role access')}><MoreRoleAccess/></SettingsSection>}
      <SettingsSection title={ui('Help and guidance')}><p className="text-sm text-muted-foreground">{ui('Use the module list to open your workspaces. Each screen keeps its help buttons, filters and reports. Your role determines the actions available to you.')}</p></SettingsSection>
    </div>
    <button type="button" onClick={()=>logout()} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border bg-white text-sm font-semibold text-red-700"><LogOut size={18}/>{ui('Sign Out')}</button>
  </div>;
}
