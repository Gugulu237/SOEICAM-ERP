import {productPresentation,normalizeProductText} from './product-images.js';
import {variantFamily,canonicalSize} from './product-variants.js';
import {compareProductSizes,sortProductRows} from './product-sorting.js';

// Presentation only: compatible mass/volume labels group together without
// changing stock units, product IDs, quantities or historical product records.
function normalizePackSize(value) {
  const size=canonicalSize(value);
  const milligrams=size.match(/^(\d+(?:[.,]\d+)?)\s*mg$/i);
  if(milligrams)return canonicalSize(Number(milligrams[1].replace(',','.'))/1000+' g');
  const volume=normalizeProductText(size).trim().match(/^(\d+(?:\.\d+)?)\s*(ml|cl|l|litres?|liters?)$/);
  if(!volume)return size;
  const multiplier=volume[2]==='ml'?1:volume[2]==='cl'?10:1000;
  return Math.round(Number(volume[1])*multiplier*1e6)/1e6+' ml';
}
export function cataloguePackSize(product,shown=productPresentation(product)) {
  if(String(product.size??'').trim())return normalizePackSize(product.size);
  const matches=String(product.name||'').match(/\b\d+(?:[.,]\d+)?\s*(?:kg|mg|ml|cl|g|l|grammes?|grams?|kilogrammes?|kilograms?|litres?|liters?)\b/gi)||[];
  const sizes=new Set(matches.map(normalizePackSize));
  if(sizes.size===1)return [...sizes][0];
  return sizes.size?'':normalizePackSize(shown.size);
}
export function catalogueProduct(product) {
  const shown=productPresentation(product);
  const family=variantFamily(product)||'other';
  const size=cataloguePackSize(product,shown);
  return {product,family,size,search:normalizeProductText([product.name,product.sku,product.category,product.flavor,shown.flavor,size].filter(Boolean).join(' '))};
}
export const CATALOGUE_FAMILIES=[['brasse','Brassé'],['boire','À boire'],['other','Other products']];
export function catalogueSections(rows,sort='size') {
  return CATALOGUE_FAMILIES.flatMap(([family,label])=>{
    const items=rows.filter(row=>row.family===family);
    const sizes=[...new Set(items.map(row=>row.size))].sort((a,b)=>compareProductSizes(a,b,sort==='size-desc'));
    // Explicit name/flavour sorting remains available. Size order is the default.
    if(sort==='name'||sort==='flavour')return items.length?[{key:family,label,size:'',rows:sortProductRows(items,sort,row=>row.product)}]:[];
    return sizes.map(size=>({key:family+':'+size,label,size,rows:sortProductRows(items.filter(row=>row.size===size),'flavour',row=>row.product)}));
  });
}

