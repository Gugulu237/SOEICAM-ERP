import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require = createRequire(import.meta.url);
const resolveDir = process.cwd();
const compiled = await build({
  stdin: {resolveDir, loader:'jsx', contents:`
    import React from 'react';
    import {renderToStaticMarkup} from 'react-dom/server';
    import {setLanguage} from './src/lib/i18n.js';
    import Grid from './src/components/inventory/OutletExpiryProductGrid.jsx';
    export function render(props) {
      setLanguage('en');
      return renderToStaticMarkup(React.createElement(Grid, props));
    }
  `},
  bundle:true, platform:'node', format:'cjs', write:false,
  plugins:[{name:'expiry-catalog-interactions', setup(builder) {
    builder.onResolve({filter:/^react$/}, args => args.importer.endsWith('OutletExpiryProductGrid.jsx')
      ? {path:'react', namespace:'catalog-helpers'} : undefined);
    builder.onLoad({filter:/.*/, namespace:'catalog-helpers'}, () => ({resolveDir, contents:`
      import React from ${JSON.stringify(require.resolve('react'))};
      export const useState = value => globalThis.__expiryCatalog.state('grid', value);
      export const useMemo = calculate => calculate();
      export default {...React, createElement(type, props, ...children) {
        if (props?.onChange) globalThis.__expiryCatalog.capture('input', props);
        if (type === 'button') globalThis.__expiryCatalog.capture('button', props, children);
        return React.createElement(type, props, ...children);
      }};
    `}));
  }}]
});
const module = {exports:{}};
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, module, module.exports);

test('the expiry grid uses sales packshots and family/size sections, searches by accent and code, and keeps entered counts across filters', t => {
  const r = globalThis.__expiryCatalog = hookRuntime();
  t.after(() => { delete globalThis.__expiryCatalog; });
  const products = [
    {id:'cup', name:'YOLA Brassé nature', product_family:'Yaourt brassé', size:'500 g', image_url:'/custom-cup.png', sku:'NAT-50', available_quantity:4},
    {id:'bottle', name:'YOLA à boire vanille', product_family:'Yaourt à boire', size:'330 ml', sku:'BTL-33', available_quantity:7}
  ];
  let rows = [{id:'cup', qty:'2'}];
  const changed = [];
  const draw = () => {
    r.beforeRender();
    return module.exports.render({products, rows, onQuantityChange:(id, raw) => changed.push([id, raw])});
  };
  const field = label => r.controls.find(p => p['aria-label'] === label);
  const html = draw();
  assert.match(html, /<section aria-label="Brassé · 500 g"/);
  assert.match(html, /<section aria-label="À boire · 330 ml"/);
  assert.match(html, /src="\/custom-cup.png"/);
  assert.match(html, /drink-vanille-330ml/);
  field('Search products').onChange({target:{value:'NAT brassé'}});
  assert.doesNotMatch(draw(), /Expired units: YOLA à boire vanille/);
  assert.equal(field('Expired units: YOLA Brassé nature').value, '2');
  field('Expired units: YOLA Brassé nature').onChange({target:{value:'0'}});
  assert.deepEqual(changed, [['cup', '0']]);
  field('Search products').onChange({target:{value:''}});
  rows = [{id:'cup', qty:'2.5'}, ...Array.from({length:49}, (_, n) => ({id:'other-'+n, qty:'1'}))];
  assert.match(draw(), /whole number from 0 to 4/);
  assert.equal(field('Expired units: YOLA Brassé nature')['aria-invalid'], true);
  assert.equal(field('Expired units: YOLA Brassé nature').disabled, false);
  assert.equal(field('Expired units: YOLA à boire vanille').disabled, true);
});

test('an unresolved delivery has a scoped journal link and leaves the proven quantity selectable', t => {
  const r = globalThis.__expiryCatalog = hookRuntime();
  t.after(() => { delete globalThis.__expiryCatalog; });
  const products = [{
    id:'sample', name:'Test package', available_quantity:3, shelf_quantity:9, cost_issue:'Unproved delivery',
    cost_review:{reference:'DEMO-ORDER', date:'2025-08-12', journal_id:'test/journal'},
  }];
  const draw = () => {r.beforeRender(); return module.exports.render({products,rows:[],onQuantityChange:()=>{}});};
  let html = draw();
  assert.match(html, /<details id="returnable-sample-cost"[^>]*><summary[^>]*>Delivery cost to review/);
  assert.match(html, /Delivery DEMO-ORDER/);
  assert.match(html, /<time dateTime="2025-08-12">2025-08-12<\/time>/i);
  assert.match(html, /href="\/accounting\/journals\/test%2Fjournal" target="_blank"/);
  const field = r.controls.find(p=>p['aria-label']==='Expired units: Test package');
  assert.equal(field.max,3);assert.equal(field.disabled,false);
  products[0].cost_review.journal_id='';
  html=draw();
  assert.match(html,/Delivery DEMO-ORDER/);assert.doesNotMatch(html,/\/accounting\/journals\//);
});
