import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require=createRequire(import.meta.url);

test('treasury periods filter dated transaction rows and exports while the account register keeps its current balance',async()=>{
  const fixture=hookRuntime();
  fixture.transactions=[
    {id:'older',transaction_date:'2025-12-31'},
    {id:'first',transaction_date:'2026-11-01'},
    {id:'last',transaction_date:'2026-11-30'},
    {id:'later',transaction_date:'2026-12-01'},
    {id:'undated'},
  ];
  fixture.accounts=[{id:'cash',name:'Cash',balance:450000}];
  const mocks={
    '@/api/erpClient':'export const erp={entities:{TreasuryAccount:"accounts",TreasuryTransaction:"transactions"}};',
    '@/lib/field-pos':'export const readAll=async entity=>globalThis.__treasuryPeriod[entity];',
    '@/lib/router':'export const useNavigate=()=>()=>{};',
    '@/hooks/useCurrentUser':'export const useCurrentUser=()=>({isAdmin:true});',
    '@/components/shared/DataTable':'export default props=>{globalThis.__treasuryPeriod.table=props;return null;};',
    '@/components/shared/ReportExport':'export default props=>{globalThis.__treasuryPeriod.accountReport=props.report;return null;};',
    '@/components/accounting/AccountingPeriodPicker':'export default props=>{globalThis.__treasuryPeriod.picker=props;return null;};',
    '@/components/shared/PageHeader':'export default ()=>null;',
  };
  const output=await build({
    stdin:{contents:"import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Treasury from './src/views/Treasury.jsx';export const render=()=>renderToStaticMarkup(React.createElement(Treasury));",resolveDir:process.cwd(),loader:'jsx'},
    bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'treasury-fixture',setup(b){
      b.onResolve({filter:/^react$/},a=>a.importer.endsWith('Treasury.jsx')?{path:'hooks',namespace:'fixture'}:undefined);
      b.onResolve({filter:/^@\//},a=>Object.hasOwn(mocks,a.path)||a.path.startsWith('@/components/treasury/')?{path:a.path,namespace:'fixture'}:undefined);
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({resolveDir:process.cwd(),contents:a.path==='hooks'
        ? `import React from ${JSON.stringify(require.resolve('react'))};export default React;
          export const useState=v=>globalThis.__treasuryPeriod.state('treasury',v),useEffect=(fn,deps)=>globalThis.__treasuryPeriod.effect('treasury',fn,deps),useMemo=React.useMemo;
          export const useCallback=fn=>globalThis.__treasuryPeriod.ref('treasury',fn).current;`
        : mocks[a.path] || 'export default ()=>null;'}));
    }}],
  });
  const module={exports:{}};
  new Function('require','module','exports',output.outputFiles[0].text)(require,module,module.exports);
  const paint=()=>{fixture.beforeRender();return module.exports.render();};
  globalThis.__treasuryPeriod=fixture;
  try {
    paint();await fixture.flush();paint();
    assert.equal(fixture.picker.allowOpen,true);
    assert.deepEqual(fixture.table.data,fixture.transactions);
    const ids=()=>fixture.table.data.map(row=>row.id);
    fixture.picker.onChange({from:'2026-11-01',to:'2026-11-30'});paint();
    assert.deepEqual(ids(),['first','last']);
    assert.deepEqual(fixture.table.exportMetadata,[['From','2026-11-01'],['To','2026-11-30']]);
    assert.deepEqual(fixture.table.exportPeriod,{from:'2026-11-01',to:'2026-11-30'});
    assert.equal(fixture.table.workbookSections(fixture.table.data)[1].rows.length,2);
    fixture.picker.onValidityChange(false);paint();assert.equal(fixture.table.exportDisabled,true);
    fixture.picker.onValidityChange(true);paint();assert.equal(fixture.table.exportDisabled,false);
    assert.equal(fixture.accountReport.sections[0].totals[0].at(-1),450000);
    fixture.picker.onChange({from:'',to:'2025-12-31'});paint();
    assert.deepEqual(ids(),['older']);
    fixture.picker.onChange({from:'2026-12-01',to:''});paint();
    assert.deepEqual(ids(),['later']);
    fixture.picker.onChange({from:'',to:''});paint();
    assert.deepEqual(fixture.table.data,fixture.transactions);
  } finally {fixture.cleanup();delete globalThis.__treasuryPeriod;}
});
