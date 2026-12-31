import {inventoryGroup,PRODUCT_FAMILIES,inventoryVariants} from './inventory-groups.js';
import {isAssemblyInventoryType} from './item-types.js';
import {compareProductSizes,sortProductRows} from './product-sorting.js';
import {getLocale} from './i18n.js';

// Section headings never count as stock rows. Build sections for the whole
// filtered result before slicing so one SKU occupies exactly one page slot.
export function inventoryBrowseSections(rows,sort,productFor) {
  const flat = items=>({key:'items',label:'',size:null,rows:items});
  if(sort!=='family-size')return [flat(sortProductRows(rows,sort,productFor))];

  const families=new Map(),others=[];
  for(const row of rows){
    const product=productFor(row);
    if(!isAssemblyInventoryType(product.inventory_type)){others.push(row);continue;}
    const family=inventoryGroup(product),size=inventoryVariants(product).size;
    if(!families.has(family))families.set(family,new Map());
    const sizes=families.get(family);
    if(!sizes.has(size))sizes.set(size,[]);
    sizes.get(size).push(row);
  }
  const custom=[...families.keys()].filter(family=>!PRODUCT_FAMILIES.includes(family)&&family!=='Unassigned finished products');
  custom.sort((a,b)=>a.localeCompare(b,getLocale(),{numeric:true}));
  const sections=[];
  for(const family of [...PRODUCT_FAMILIES,...custom,'Unassigned finished products']){
    const sizes=families.get(family);
    if(!sizes)continue;
    const label=family===PRODUCT_FAMILIES[0]?'Brassé':family===PRODUCT_FAMILIES[1]?'Drinkable':family;
    for(const size of [...sizes.keys()].sort(compareProductSizes)){
      sections.push({key:JSON.stringify([family,size]),label,size,rows:sortProductRows(sizes.get(size),'flavour',productFor)});
    }
  }
  if(others.length)sections.push({...flat(sortProductRows(others,'name',productFor)),label:sections.length?'Other stock items':''});
  return sections;
}

export function inventoryPageSections(sections,offset,limit){
  const visible=[];
  let start=0;
  for(const section of sections){
    const first=Math.max(0,offset-start);
    const last=Math.min(section.rows.length,offset+limit-start);
    if(first<last)visible.push({...section,offset:start+first-offset,rows:section.rows.slice(first,last)});
    start+=section.rows.length;
    if(start>=offset+limit)break;
  }
  return visible;
}
