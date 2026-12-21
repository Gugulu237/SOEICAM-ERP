import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

test('Hotesse UI shows informational shelf stock, delivery batch quantities and priced daily sales and zero-sale reports', async () => {
  const output = await build({ stdin: { contents: `
    import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server';
    import Workspace from './src/components/outlets/HotesseWorkspace.jsx';
    import History from './src/components/outlets/OutletDeliveryHistory.jsx';
    import {DailyReportFields as Daily} from './src/components/outlets/OutletDailyReportForm.jsx';
    import Retail from './src/components/outlets/OutletRetailSaleForm.jsx';
    import Check from './src/components/outlets/OutletShelfCheckForm.jsx';
    export function render(mode,props) {return renderToStaticMarkup(React.createElement({workspace:Workspace,history:History,daily:Daily,check:Check,retail:Retail}[mode],props));}
  `, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, platform: 'node', format: 'cjs', write: false,
    plugins: [{ name: 'hotesse-ui', setup(b) {
      b.onResolve({ filter: /^@\/api\/erpClient$/ }, () => ({ path: 'erp', namespace: 'mock' }));
      b.onResolve({ filter: /^@\/components\/ui\/dialog$/ }, () => ({ path: 'dialog', namespace: 'mock' }));
      b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: path === 'erp' ? 'export const erp={};' : `import React from 'react'; const Box=({children})=>React.createElement('div',{},children); export const Dialog=Box,DialogContent=Box,DialogHeader=Box,DialogTitle=Box,DialogDescription=Box;`, resolveDir: process.cwd() }));
    } }] });
  const module = { exports: {} }; new Function('require', 'module', 'exports', output.outputFiles[0].text)(require, module, module.exports);
  const location = { id: 'point', customer_name: 'Registered supermarket', name: 'Main shop' };
  const product = { id: 'p', name: 'YOLA', storage_unit: 'ea', inventory_type: 'assembly', opening_quantity: 20, display_quantity: 0, supplied_quantity: 20, cumulative_supplied: 20 };
  const delivery = { key: 'delivery', document_number: 'FS-001', date: '2026-10-18', lines: [{ product_id: 'p', product_name: 'YOLA', unit: 'ea', quantity: 20, lot_number: 'BATCH-20261018', expiry_date: '2026-11-18' }] };
  const data={date:'2026-10-18',locations:[location],outletProducts:{point:[product]},outletDeliveries:{point:[delivery]}};
  const landing=module.exports.render('workspace',{data});assert.match(landing,/My point of sale/);assert.match(landing,/Performance &amp; rewards/);assert.match(landing,/Point of sale tasks/);assert.match(landing,/Stock-out/);assert.match(landing,/grid-cols-2/);assert.doesNotMatch(landing,/Estimated rewards/);
  const markup = module.exports.render('workspace', {data,activeTab:'today'});
  assert.match(markup, /My point of sale/);assert.doesNotMatch(markup,/Point of sale tasks/);assert.match(markup, /Stock-out/); assert.match(markup, /Record today’s sales/); assert.match(markup, /Supplies &amp; batches/);
  const history = module.exports.render('history', { deliveries: [delivery], onCount() {} });
  assert.match(history, /BATCH-20261018/); assert.match(history, /20 ea/); assert.match(history, /Count shelves after delivery/);
  const formProps = { location, products: [product], snapshotKey: 'snapshot', onClose() {}, onDone() {} };
  const daily = module.exports.render('daily', {...formProps,deliveries:[delivery],products:[{...product,today_sold_quantity:5}]});
  assert.match(daily,/value="5"/);assert.match(daily,/Delivered to branch/);assert.match(daily,/FS-001/);assert.match(daily,/Save draft/);
  const correction=module.exports.render('daily',{...formProps,report:{id:'daily',status:'reviewed',revision:2,lines:[{product_id:'p',sold_quantity:7,quantity:13,observed_price:700}]},products:[{...product,retail_price:700,price_source:'report'}]});
  assert.match(correction,/Reason for correction/);assert.match(correction,/value="7"/);assert.match(correction,/value="13"/);assert.match(correction,/readOnly|readonly/i);
  const retail=module.exports.render('retail',{...formProps,product:{...product,display_quantity:15,today_sold_quantity:5}});assert.match(retail,/Report units sold/);assert.match(retail,/Units sold now/);assert.match(retail,/Remaining after this report/);assert.match(retail,/Save sales report/);
  assert.match(daily, /Reported sold at branch/); assert.match(daily, /Closing stock count/); assert.match(daily, /Retail price per unit \*/);
  assert.match(daily, /Enter a price for each product sold/); assert.match(daily, /Management confirms this report for your sales bonus/);
  const retailInput = daily.match(/Retail price per unit \*[\s\S]*?(<input[^>]+>)/)?.[1];
  assert.ok(retailInput); assert.match(retailInput, /required/);
  const zero=module.exports.render('daily',formProps); assert.doesNotMatch(zero.match(/Retail price per unit[\s\S]*?(<input[^>]+>)/)?.[1]||'',/required/);
  const check = module.exports.render('check', { ...formProps, delivery });
  assert.match(check, /Shelf count after delivery/); assert.match(check, /BATCH-20261018/); assert.match(check, /Total remaining on shelves/);
  assert.match(check, /does not create a sale/); assert.doesNotMatch(check, /selling price/i);
});
