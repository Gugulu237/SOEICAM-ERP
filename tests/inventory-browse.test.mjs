import test from 'node:test';
import assert from 'node:assert/strict';
import {inventoryBrowseSections,inventoryPageSections} from '../src/lib/inventory-browse.js';

test('finished inventory groups existing and legacy items by family and comparable pack sizes',()=>{
  const item=(id,name,fields={})=>({id,name,inventory_type:'assembly',...fields});
  const products=[
    item('b','Vanille',{product_family:'Yaourt brassé',size:'1 kg'}),
    item('a','Brassé nature 250 G',{inventory_type:'finished_product'}),
    item('c','Stirred strawberry',{product_family:'Stirred yogurt',size:'1000 g'}),
    item('d','À boire nature 330 g'),
    item('e','Drinkable vanilla',{size:'33 cl'}),
    item('f','Drinkable citron',{size:'330ml'}),
    item('g','Drinkable two formats 250g / 500g'),
    item('h','Other',{product_family:'Seasonal',size:'Box'}),
    item('i','Unclassified'),item('j','Sugar',{inventory_type:'raw_material'}),
  ];
  const before=structuredClone(products);
  const rows=products.map((product,i)=>({product,quantity:i+1})),sections=inventoryBrowseSections(rows,'family-size',r=>r.product);
  assert.deepEqual(sections.map(s=>[s.label,s.size]),[
    ['Brassé','250 g'],['Brassé','1000 g'],['Drinkable','330 g'],['Drinkable','330 ml'],
    ['Drinkable',''],['Seasonal','Box'],['Unassigned finished products',''],['Other stock items',null]
  ]);
  const pages=[0,3,6,9].flatMap(offset=>inventoryPageSections(sections,offset,3));
  assert.deepEqual(pages.flatMap(s=>s.rows),sections.flatMap(s=>s.rows));
  assert.deepEqual(new Set(pages.flatMap(s=>s.rows)),new Set(rows));
  assert.deepEqual(pages.filter(s=>s.label==='Drinkable'&&s.size==='330 ml').flatMap(s=>s.rows).map(r=>r.product.id).sort(),['e','f']);
  assert.deepEqual(products,before);
  const byName=inventoryBrowseSections(rows,'name',r=>r.product);
  assert.equal(byName.length,1);assert.equal(byName[0].label,'');
  assert.equal(byName[0].rows.length,rows.length);
});
