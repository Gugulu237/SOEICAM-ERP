'use client';

import React, {useMemo, useRef, useState} from 'react';
import {Check, ChevronDown, MapPin, Store} from 'lucide-react';
import PickerPopdown from '@/components/ui/picker-popdown';
import {Command, CommandEmpty, CommandInput, CommandItem, CommandList} from '@/components/ui/command';
import {useLocaleRender} from '@/lib/localization';
import {normalizeProductText} from '@/lib/product-images';

function groupPoints(points, language) {
  const groups = new Map();
  for (const point of points) {
    const id = point.group_id || point.customer_id;
    if (!id || !point.key) continue;
    if (!groups.has(id)) {
      groups.set(id, {
        id,
        name: point.group_name || point.customer_name || point.name,
        number: point.group_number || '',
        points: [],
      });
    }
    groups.get(id).points.push(point);
  }
  const compare = new Intl.Collator(language, {numeric:true, sensitivity:'base'}).compare;
  return [...groups.values()].sort((a,b) => compare(a.name,b.name) || compare(a.id,b.id));
}

function matchOption(value, search, keywords) {
  const text = normalizeProductText((keywords || [value]).join(' '));
  return text.includes(normalizeProductText(search).trim()) ? 1 : 0;
}

function PointDropdown({title, chooseLabel, searchLabel, emptyLabel, icon:Icon, choices, value, open, onOpenChange, onChoose, disabled, triggerRef, shouldRestoreFocus}) {
  const localAnchor = useRef(null);
  const anchor = triggerRef || localAnchor;
  const selectedLabel = React.useId();
  const selected = choices.find(choice => choice.id === value);
  return <div className="min-w-0">
    <button type="button" ref={anchor} aria-label={chooseLabel} aria-describedby={selected ? selectedLabel : undefined}
      aria-haspopup="dialog" aria-expanded={open} disabled={disabled || !choices.length}
      onClick={() => onOpenChange(!open)}
      className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-input bg-card px-3 py-2 text-left hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
      <Icon aria-hidden="true" size={19} className="shrink-0 text-primary"/>
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-muted-foreground">{title}</span>
        <span id={selectedLabel} className="block break-words text-sm font-semibold">{selected?.label || chooseLabel}</span>
      </span>
      <ChevronDown aria-hidden="true" size={17} className="shrink-0 text-muted-foreground"/>
    </button>
    {open && !disabled && <PickerPopdown anchorRef={anchor} onOpenChange={onOpenChange} label={chooseLabel} focusSelector="input" shouldRestoreFocus={shouldRestoreFocus}>
      <Command label={chooseLabel} filter={matchOption} loop>
        <CommandInput aria-label={searchLabel} placeholder={searchLabel}/>
        <CommandList className="max-h-[min(38dvh,16rem)] overflow-y-auto overscroll-contain">
          <CommandEmpty><span role="status">{emptyLabel}</span></CommandEmpty>
          {choices.map(choice => <CommandItem key={choice.id} value={choice.id}
            keywords={[choice.label, choice.hint || '', ...(choice.keywords || [])]}
            className="min-h-11 cursor-pointer px-3 py-2" onSelect={() => onChoose(choice.id)}>
            <span className="min-w-0 flex-1">
              <span className="block break-words font-medium">{choice.label}</span>
              {choice.hint && <span className="block text-xs text-muted-foreground">{choice.hint}</span>}
            </span>
            {choice.id === value && <Check size={16} aria-hidden="true" className="shrink-0 text-primary"/>}
          </CommandItem>)}
        </CommandList>
      </Command>
    </PickerPopdown>}
  </div>;
}

export default function OutletExpiryPointPicker({points, groupId, pointKey, onSelect, disabled=false}) {
  const language = useLocaleRender();
  const french = language === 'fr';
  const [openMenu, setOpenMenu] = useState('');
  const branchTrigger = useRef(null);
  const groups = useMemo(() => groupPoints(points, language), [points, language]);
  const group = groups.find(option => option.id === groupId);
  const customerChoices = groups.map(option => {
    const total = option.points.length;
    const count = total > 1 ? total + (french ? ' points de vente' : ' sales points') : '';
    return {
      id: option.id,
      label: option.name,
      hint: [option.number, count].filter(Boolean).join(' · '),
      keywords: option.points.map(point => point.name),
    };
  });
  const branchChoices = (group?.points || []).map(point => {
    const main = point.key === 'customer:' + group.id;
    const owner = point.customer_name;
    return {
      id: point.key,
      label: point.name,
      hint: main ? (french ? 'Point de vente principal' : 'Main sales point')
        : (point.location_id && owner !== group.name && owner !== point.name ? owner : ''),
      main,
    };
  }).sort((a,b) => Number(b.main) - Number(a.main) || a.label.localeCompare(b.label, language, {numeric:true}));
  const branchMenu = 'branch:' + groupId;
  const setMenu = (menu, open) => setOpenMenu(current => open ? menu : (current === menu ? '' : current));
  function chooseCustomer(id) {
    const next = groups.find(option => option.id === id);
    if (!next || disabled) return;
    if (next.points.length === 1) {
      setOpenMenu('');
      onSelect({groupId:id, pointKey:next.points[0].key});
    } else {
      setOpenMenu('branch:' + id);
      if (id !== groupId) onSelect({groupId:id, pointKey:''});
    }
  }
  return <div className="grid gap-2 sm:grid-cols-2">
    <div className={branchChoices.length > 1 ? 'min-w-0' : 'min-w-0 sm:col-span-2'}>
      <PointDropdown title={french ? 'Client' : 'Customer'} icon={Store}
        chooseLabel={french ? 'Choisir le client' : 'Choose customer'}
        searchLabel={french ? 'Rechercher un client' : 'Search customers'}
        emptyLabel={french ? 'Aucun client trouvé.' : 'No matching customers.'}
        choices={customerChoices} value={groupId} open={openMenu === 'customers'} disabled={disabled}
        onOpenChange={open => setMenu('customers', open)} onChoose={chooseCustomer}
        shouldRestoreFocus={() => branchTrigger.current?.getAttribute('aria-expanded') !== 'true'}/>
    </div>
    {branchChoices.length > 1 && <PointDropdown key={groupId} title={french ? 'Agence' : 'Branch'} icon={MapPin} triggerRef={branchTrigger}
      chooseLabel={french ? 'Choisir l’agence' : 'Choose branch'}
      searchLabel={french ? 'Rechercher une agence' : 'Search branches'}
      emptyLabel={french ? 'Aucune agence trouvée.' : 'No matching branches.'}
      choices={branchChoices} value={pointKey} open={openMenu === branchMenu} disabled={disabled}
      onOpenChange={open => setMenu(branchMenu, open)} onChoose={key => {
        if (disabled) return;
        setOpenMenu('');
        onSelect({groupId, pointKey:key});
      }}/>}
  </div>;
}
