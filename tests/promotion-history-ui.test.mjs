import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require = createRequire(import.meta.url);
const cwd = process.cwd();
const compiled = await build({
  stdin: {resolveDir: cwd, loader: 'jsx', contents: `
    import React from 'react';
    import {renderToStaticMarkup} from 'react-dom/server';
    import {setLanguage} from './src/lib/i18n.js';
    import History from './src/components/sales/PromotionExchangeHistory.jsx';
    export function render(props, language) {
      setLanguage(language);
      return renderToStaticMarkup(React.createElement(History, props));
    }
  `},
  bundle: true, platform: 'node', format: 'cjs', write: false,
  plugins: [{name: 'promotion-history', setup(build) {
    build.onResolve({filter: /^react$/}, ({importer}) => {
      const component = importer.match(/(Promotion\w+|AccountingPeriodPicker)\.jsx$/)?.[1];
      return component && {path: component, namespace: 'report-hooks'};
    });
    build.onLoad({filter: /.*/, namespace: 'report-hooks'}, ({path}) => ({
      resolveDir: cwd, contents: `
        import React from ${JSON.stringify(require.resolve('react'))};
        const runtime=()=>globalThis.__promotionHistory, scope=${JSON.stringify(path)};
        export default {...React, createElement:(tag,props,...children)=>{
          runtime().capture(tag,props,children);
          return React.createElement(tag,props,...children);
        }};
        export const useState=value=>runtime().state(scope,value), useRef=value=>runtime().ref(scope,value);
        export const useEffect=(fn,deps)=>runtime().effect(scope,fn,deps), useMemo=fn=>fn(), useCallback=fn=>fn, useId=React.useId;
      `,
    }));
    const mocks = {
      '@/hooks/useCurrentUser': 'export const useCurrentUser=()=>globalThis.__promotionHistory.session;',
      '@/lib/router': `
        import React from 'react';
        export const useNavigate=()=>path=>globalThis.__promotionHistory.navigation.push(path);
        export const Link=({to,children,...props})=>React.createElement('a',{href:to,...props},children);
      `,
      '@/lib/business-date': "export const businessDate=()=> '2026-11-10';",
      '@/lib/localization': 'export const useLocaleRender=()=>globalThis.__promotionHistory.lang;',
      '@/lib/field-ops': `
        export async function invokeFieldOps(body) {
          const state=globalThis.__promotionHistory;
          state.calls.push(structuredClone(body));
          return {data:await state.request(body)};
        }
        export const errorMessage=error=>error.message;
      `,
      '@/components/ui/button': `
        import React from 'react';
        export function Button({children,variant,size,...props}){
          globalThis.__promotionHistory.capture('button',props,children);
          return React.createElement('button',props,children);
        }
      `,
      '@/components/ui/input': `
        import React from 'react';
        export function Input(props) {
          globalThis.__promotionHistory.capture('input',props);
          return React.createElement('input',props);
        }
      `,
    };
    for (const [path, kind] of [
      ['@/components/distribution/CentralDegustationForm', 'tasting'],
      ['@/components/inventory/OutletExpiryReceiptForm', 'expiry'],
    ]) {
      mocks[path] = `
        import React from 'react';
        export default props=>{
          globalThis.__promotionHistory.form={kind:${JSON.stringify(kind)},props};
          return React.createElement('form',{'data-stock-form':${JSON.stringify(kind)}});
        };
      `;
    }
    build.onResolve({filter: /^@\//}, ({path}) => Object.hasOwn(mocks, path) ? {path, namespace: 'report-mock'} : undefined);
    build.onResolve({filter: /^\.\/business-date\.js$/}, ({importer}) => /promotion-period\.js$/.test(importer)
      ? {path: '@/lib/business-date', namespace: 'report-mock'} : undefined);
    build.onLoad({filter: /.*/, namespace: 'report-mock'}, ({path}) => ({contents: mocks[path], resolveDir: cwd}));
  }}],
});
const mod = {exports: {}};
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, mod, mod.exports);

const november = {action: 'promotionExchangeReport', from: '2026-11-01', to: '2026-11-10'};
const october = {action: 'promotionExchangeReport', from: '2026-10-01', to: '2026-10-31'};
const line = (id, name, quantity) => ({product_id: id, product_name: name, quantity});
const retailer = {customer_id: 'fixture-retailer', customer_name: 'Sample Retailer', group_id: 'fixture-retailer', group_name: 'Sample Retailer'};
const agent = {employee_id: 'agent-a', employee_name: 'Agent A'};
const rows = [
  {...retailer, ...agent, id: 't1', kind: 'degustation', date: '2026-11-03', reference: 'FIX-TASTING-A',
    quantity: 2, value: 37.18, lines: [line('fixture-alpha', 'Test Batch Alpha', 2)]},
  {...retailer, customer_id: 'fixture-retailer-annex', customer_name: 'Sample Retailer Annex', employee_id: 'agent-b', employee_name: 'Agent B',
    id: 'e1', kind: 'exchange', date: '2026-11-05', reference: 'FIX-EXCHANGE-B',
    quantity: 1, value: 52, lines: [line('fixture-beta', 'Test Batch Beta', 1)]},
  {...retailer, ...agent, id: 'r1', kind: 'return', date: '2026-11-09', reference: 'FIX-RETURN-C',
    location_id: 'fixture-location-02', location_name: 'Sample Outlet Two', quantity: 3, value: 156.45, original_cost: 167.45, recovered_value: 11,
    journal_id: 'journal-r1', journal_number: 'FIX-JOURNAL-C',
    lines: [{...line('fixture-gamma', 'Test Batch Gamma', 2), recovered: [line('fixture-pot', 'Sample Reusable Pot', 2)]}, line('fixture-delta', 'Test Batch Delta', 1)]},
  {id: 't2', kind: 'degustation', date: '2026-11-07', reference: 'FIX-TASTING-D', ...agent,
    employee_id: '', employee_name: 'Unverified name', employee_attribution_missing: true,
    quantity: 1, value: 24, lines: [line('fixture-epsilon', 'Test Batch Epsilon', 1)]},
];

function elementText(node) {
  if (Array.isArray(node)) return node.map(elementText).join(' ');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return node?.props ? elementText(node.props.children) : '';
}

function fixture({role = 'admin', readOnly = false, accountingEntryAllowed = false, lang = 'en'} = {}) {
  const state = hookRuntime();
  const accountant = role === 'warehouse_manager';
  const manager = role === 'admin';
  state.lang = lang;
  state.calls = [];
  state.session = {
    user: {id: 'login', role}, role, principalRole: role, loading: false,
    allowedModules: manager || accountant ? ['accounting', 'sales', 'inventory'] : ['sales'],
    employee: {id: 'agent-a', user_id: 'login', full_name: 'Agent A', status: 'active', assigned_role: accountant ? 'accountant' : role},
  };
  state.history = {
    from: november.from, to: november.to, allEmployees: manager || accountant, costs_visible: manager || accountant,
    employeeId: manager || accountant ? '' : 'agent-a', employee: manager || accountant ? null : state.session.employee,
    records: manager || accountant ? rows : rows.filter(row => row.employee_id === 'agent-a' && row.kind === 'degustation').map(row => ({...row, value: null})),
  };
  state.request = async ({from, to}) => ({...state.history, from, to,
    records: state.history.records.filter(row => row.date >= from && row.date <= to)});
  const capture = state.capture.bind(state);
  state.capture = (tag, props, children) => {
    capture(tag, props, children);
    if (tag === 'button') {
      const button = state.buttons.at(-1);
      button.text = elementText(children).replace(/\s+/g, ' ').trim();
      button.name = props?.['aria-label'] || button.text;
    }
  };
  globalThis.__promotionHistory = state;
  return {
    state,
    draw() {
      state.beforeRender();
      state.form = null;
      return mod.exports.render({readOnly, accountingEntryAllowed}, state.lang);
    },
    async settle() {
      this.draw();
      await state.flush();
      this.draw();
      await state.flush();
      return this.draw();
    },
    close() { state.cleanup(); delete globalThis.__promotionHistory; },
  };
}

const namedButton = (state, name) => state.buttons.find(button => button.name === name);
const customerButtons = state => state.buttons.filter(button => typeof button['aria-expanded'] === 'boolean');
const customerButton = (state, name) => customerButtons(state).find(button => button.text.includes(name));
const control = (state, name) => state.controls.find(input => input['aria-label'] === name);
function change(control, value) {
  assert.ok(control, 'expected the filter to be available');
  control.onChange({target: {value}});
}
function click(button) {
  assert.ok(button, 'expected an actionable button');
  assert.notEqual(button.disabled, true);
  button.onClick();
}

test('management sees a collapsed total per customer and can drill down to receipts from all their branches', async t => {
  const f = fixture();
  t.after(() => f.close());
  const html = await f.settle();
  assert.deepEqual(f.state.calls, [november]);
  for (const title of ['Collect Returns', 'Issue Degustation']) {
    const card = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].find(([markup]) => markup.includes('aria-label="' + title + '"'));
    assert.ok(card && card[0].includes('<svg'), 'graphic entry action: ' + title);
    assert.ok(card.index < html.indexOf('History by customer'));
  }
  assert.equal(customerButtons(f.state).length, 2);
  const retailerRow = customerButton(f.state, 'Sample Retailer');
  assert.equal(retailerRow['aria-expanded'], false);
  assert.match(retailerRow.text, /245\.63 FCFA/);
  assert.doesNotMatch(html, /FIX-RETURN-C|FIX-TASTING-D|FIX-EXCHANGE-B|Test Batch Gamma|Sample Outlet Two/);
  click(retailerRow);
  const detail = f.draw();
  assert.equal(customerButton(f.state, 'Sample Retailer')['aria-expanded'], true);
  for (const text of ['FIX-RETURN-C', 'FIX-TASTING-A', 'FIX-EXCHANGE-B', 'Test Batch Gamma', 'Test Batch Delta', 'Test Batch Beta', 'Sample Outlet Two', '156.45 FCFA', 'Sample Reusable Pot', '11 FCFA', '167.45 FCFA']) {
    assert.ok(detail.includes(text), text);
  }
  assert.match(detail, /href="\/accounting\/journals\/journal-r1"/);
  assert.doesNotMatch(detail, /FIX-TASTING-D|Test Batch Epsilon/);
  assert.ok(detail.indexOf('FIX-RETURN-C') < detail.indexOf('FIX-EXCHANGE-B'));
  click(customerButton(f.state, 'Sample Retailer'));
  assert.doesNotMatch(f.draw(), /FIX-RETURN-C/);
  click(customerButton(f.state, 'No specific customer'));
  const anonymous = f.draw();
  assert.match(anonymous, /FIX-TASTING-D/);
  assert.match(anonymous, /Employee not recorded/);
  assert.doesNotMatch(anonymous, /Unverified name/);
  assert.equal(f.state.calls.length, 1);
});

test('activity and customer filters update both the row and period totals; missing receipt costs stay unknown', async t => {
  const f = fixture();
  t.after(() => f.close());
  f.state.history.records = [...rows, {...rows[1], id: 'unvalued', reference: 'FIX-EXCHANGE-UNVALUED', value: null}];
  await f.settle();
  assert.match(customerButton(f.state, 'Sample Retailer').text, /Value unavailable/);
  change(control(f.state, 'History type'), 'return');
  const returns = f.draw();
  assert.equal(customerButtons(f.state).length, 1);
  assert.match(customerButton(f.state, 'Sample Retailer').text, /156\.45 FCFA/);
  assert.equal(returns.match(/156\.45 FCFA/g)?.length, 2);
  change(control(f.state, 'History type'), 'all');
  f.draw();
  change(control(f.state, 'History customer'), 'unassigned');
  const filtered = f.draw();
  assert.equal(customerButtons(f.state).length, 1);
  assert.match(customerButton(f.state, 'No specific customer').text, /24 FCFA/);
  assert.equal(filtered.match(/24 FCFA/g)?.length, 2);
  assert.equal(f.state.calls.length, 1);
});

test('a verified delivery appears once under exchanges with its collection slip and per-line journal', async t => {
  const f = fixture();
  t.after(() => f.close());
  f.state.history.records = [{...rows[1], source:'replacement_delivery', reference:'SUPPLY-VOUCHER', value:100,
    lines:[{...rows[1].lines[0],return_reference:'RETURN-VOUCHER',journal_id:'fresh-posting',journal_number:'FRESH-JOURNAL'}]}];
  await f.settle();
  change(control(f.state, 'History type'), 'exchange');
  f.draw();
  click(customerButton(f.state,'Sample Retailer'));
  const detail = f.draw();
  assert.match(detail,/Replacement delivery/);
  assert.equal(detail.match(/SUPPLY-VOUCHER/g)?.length,1);
  assert.match(detail,/Collection receipt/);
  assert.match(detail,/RETURN-VOUCHER/);
  assert.match(detail,/href="\/accounting\/journals\/fresh-posting"/);
  assert.doesNotMatch(detail,/Expired loss|Recovered packaging/);
});

test('entry buttons open each form directly and an employee history filter never selects the issuing employee', async t => {
  const f = fixture();
  t.after(() => f.close());
  await f.settle();
  change(control(f.state, 'History employee'), 'agent-b');
  f.draw();
  assert.equal(customerButtons(f.state).length, 1);
  assert.match(customerButton(f.state, 'Sample Retailer').text, /52 FCFA/);
  click(namedButton(f.state, 'Issue Degustation'));
  assert.match(f.draw(), /data-stock-form="tasting"/);
  const tastingProps = f.state.form.props;
  assert.ok(!tastingProps.accountingEntry);
  for (const field of ['employeeId', 'employee', 'allEmployees', 'customerId']) assert.equal(tastingProps[field], undefined);
  tastingProps.onSaved();
  await f.settle();
  assert.equal(f.state.form, null);
  click(namedButton(f.state, 'Collect Returns'));
  assert.match(f.draw(), /data-stock-form="expiry"/);
  f.state.form.props.onSaved({id: 'new-receipt'});
  await f.settle();
  assert.equal(f.state.form.kind, 'expiry');
  f.state.form.props.onClose();
  f.draw();
  assert.equal(f.state.form, null);
  assert.deepEqual(f.state.navigation, []);
  assert.deepEqual(f.state.calls, [november, november, november]);
});

test('the active Accountant can issue tastings and collect expired goods from read-only sales', async t => {
  const f = fixture({role: 'warehouse_manager', readOnly: true, accountingEntryAllowed: true});
  t.after(() => f.close());
  await f.settle();
  click(namedButton(f.state, 'Issue Degustation'));
  f.draw();
  assert.equal(f.state.form?.props.accountingEntry, true);
  f.state.form.props.onClose();
  f.draw();
  click(namedButton(f.state, 'Collect Returns'));
  f.draw();
  assert.equal(f.state.form?.kind, 'expiry');
  assert.equal(namedButton(f.state, 'Record exchange'), undefined);
});

test('personal history hides monetary values, and an effective admin role cannot enable collection', async t => {
  const f = fixture({role: 'commercial', accountingEntryAllowed: true});
  t.after(() => f.close());
  f.state.session.role = 'admin';
  const summary = await f.settle();
  assert.deepEqual(f.state.calls, [november]);
  assert.equal(namedButton(f.state, 'Collect Returns'), undefined);
  assert.equal(control(f.state, 'History employee'), undefined);
  assert.doesNotMatch(summary, /FCFA|Agent B/);
  click(customerButton(f.state, 'Sample Retailer'));
  const detail = f.draw();
  assert.match(detail, /FIX-TASTING-A/);
  assert.doesNotMatch(detail, /FCFA|FIX-EXCHANGE-B|FIX-RETURN-C/);
  click(namedButton(f.state, 'Issue Degustation'));
  f.draw();
  assert.ok(!f.state.form.props.accountingEntry);
});

test('read-only history reloads the selected period without retaining customers or showing stock actions', async t => {
  const f = fixture({readOnly: true});
  t.after(() => f.close());
  f.state.history.records = [...rows, {...rows[0], id: 'oct', reference: 'FIX-TASTING-OLD', date: '2026-10-25',
    customer_id: 'fixture-retailer-two', group_id: 'fixture-retailer-two', customer_name: 'Sample Buyer Two', group_name: 'Sample Buyer Two', value: 91}];
  await f.settle();
  change(control(f.state, 'History employee'), 'agent-b');
  f.draw();
  assert.equal(namedButton(f.state, 'Issue Degustation'), undefined);
  assert.equal(namedButton(f.state, 'Collect Returns'), undefined);
  assert.equal(namedButton(f.state, 'Record exchange'), undefined);
  click(namedButton(f.state, 'Last month'));
  const html = await f.settle();
  assert.equal(control(f.state, 'History employee').value, '');
  assert.deepEqual(f.state.calls, [november, october]);
  assert.match(html, /Sample Buyer Two/);
  assert.match(customerButton(f.state, 'Sample Buyer Two').text, /91 FCFA/);
  assert.doesNotMatch(html, /Sample Retailer|245\.63 FCFA|FIX-TASTING-OLD/);
});

test('late responses and report errors cannot display stale totals or real-looking zero balances', async t => {
  const f = fixture();
  t.after(() => f.close());
  let finishNovember;
  f.state.request = request => request.from === november.from
    ? new Promise(resolve => { finishNovember = resolve; })
    : Promise.reject(Error('History unavailable'));
  f.draw();
  await f.state.flush();
  const pending = f.draw();
  assert.doesNotMatch(pending, /0 FCFA|Sample Retailer/);
  click(namedButton(f.state, 'Last month'));
  const failed = await f.settle();
  assert.match(failed, /History unavailable/);
  finishNovember(f.state.history);
  await f.state.flush();
  assert.doesNotMatch(f.draw(), /0 FCFA|Sample Retailer/);
  f.state.request = async () => ({...f.state.history, from: october.from, to: october.to, records: []});
  click(namedButton(f.state, 'Retry'));
  const recovered = await f.settle();
  assert.doesNotMatch(recovered, /History unavailable|Sample Retailer/);
  assert.deepEqual(f.state.calls, [november, october, october]);
});

test('changing identity immediately discards privileged customer details, costs and open stock entry', async t => {
  const f = fixture();
  t.after(() => f.close());
  await f.settle();
  click(customerButton(f.state, 'Sample Retailer'));
  assert.match(f.draw(), /FIX-RETURN-C/);
  click(namedButton(f.state, 'Collect Returns'));
  assert.match(f.draw(), /data-stock-form="expiry"/);
  const personal = {...f.state.history, allEmployees: false, costs_visible: false, records: [{...rows[0], value: null}]};
  f.state.session = {...f.state.session, user: {id: 'staff-login', role: 'commercial'}, role: 'commercial', principalRole: 'commercial'};
  f.state.request = async () => personal;
  assert.doesNotMatch(f.draw(), /FCFA|FIX-RETURN-C|data-stock-form/);
  await f.settle();
  assert.equal(customerButtons(f.state).length, 1);
  assert.equal(customerButton(f.state, 'Sample Retailer')['aria-expanded'], false);
  assert.equal(namedButton(f.state, 'Collect Returns'), undefined);
});

test('the stock actions are available in French', async t => {
  const f = fixture({lang: 'fr'});
  t.after(() => f.close());
  const html = await f.settle();
  assert.doesNotMatch(html, /Collect Returns|Issue Degustation/);
  assert.ok(namedButton(f.state, 'Collecter les retours'));
  assert.ok(namedButton(f.state, 'Sortir des dégustations'));
  assert.match(customerButton(f.state, 'Sample Retailer').text, /245,63 FCFA/);
});

test('the promotions year picker requests a complete past year and caps the current year at today', async t => {
  const f = fixture();
  t.after(() => f.close());
  await f.settle();
  click(namedButton(f.state,'Year'));
  await f.settle();
  assert.deepEqual(f.state.calls.at(-1),{...november,from:'2026-01-01'});
  click(namedButton(f.state,'Previous year'));
  await f.settle();
  assert.deepEqual(f.state.calls.at(-1),{...november,from:'2025-01-01',to:'2025-12-31'});
});
