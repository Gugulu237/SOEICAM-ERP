import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const require=createRequire(import.meta.url);
let compiled;
async function renderer(){
  if(compiled)return compiled;
  const reports=['ChartOfAccountsManager','JournalRegister','PaymentRegister','PeriodsManager','PostingRulesManager'];
  const mocks={
    '@/hooks/useCurrentUser':"export const useCurrentUser=()=>globalThis.auditNav.session;",
    '@/hooks/usePhoneLayout':"export const usePhoneLayout=()=>globalThis.auditNav.phone;",
    '@/lib/router':`import React from 'react';
      export const Link=({to,children,...props})=><a href={to} {...props}>{children}</a>;
      export const Navigate=({to})=><i data-redirect={to}/>;
      export const useNavigate=()=>to=>{globalThis.auditNav.destination=to;};
      export const useSearchParams=()=>{const f=globalThis.auditNav;return [new URLSearchParams(f.query),fn=>{f.query=fn(new URLSearchParams(f.query)).toString();}];};`,
    '@/lib/localization':"export const useLocaleRender=()=>{};",
    '@/lib/business-date':"export const businessDate=()=>'2027-01-02';",
    '../loadMobileAccountingSummary':"export const loadMobileAccountingSummary=async()=>({});",
    '@/lib/recurring-expense-client':"export const recurringExpenseRequest=async()=>({rows:[]});",
    '@/lib/cash-confirmations':"export const canReadCashConfirmations=()=>false,loadCashConfirmations=async()=>({rows:[]});",
    './AccountingPeriodPicker':"export default props=>{globalThis.auditNav.picker=props;return null;};",
    '@/components/shared/PageHeader':`import React from 'react';export default ({title,actions,back})=>{
      globalThis.auditNav.back=back?.onClick;return <header><h1>{title}</h1>{actions}</header>;};`,
    '@/components/accounting/mobile/MobileAccountingRegisterShell':`import React from 'react';export default ({title,children,onBack})=>{
      globalThis.auditNav.back=onBack;return <main><h1>{title}</h1>{children}</main>;};`,
    '@/components/accounting/AccountingPanelBoundary':"export default ({children})=>children;",
    '@/components/ui/dropdown-menu':"const group=({children})=>children;export {group as DropdownMenu,group as DropdownMenuTrigger,group as DropdownMenuContent,group as DropdownMenuItem};",
  };
  for(const name of reports)mocks['@/components/accounting/'+name]=`import React from 'react';export default props=><p data-panel="${name}" data-readonly={String(!!props.readOnly)}/>;`;
  const output=await build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
    import Accounting from './src/views/Accounting';import {setLanguage} from './src/lib/i18n';
    export const draw=(lang='en')=>{setLanguage(lang);return renderToStaticMarkup(<Accounting/>);};`,resolveDir:process.cwd(),loader:'jsx'},
    bundle:true,format:'cjs',platform:'node',jsx:'automatic',write:false,plugins:[{name:'audit-navigation-fixtures',setup(b){
      b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],resolveDir:process.cwd(),loader:'jsx'}));
    }}]});
  const module={exports:{}};new Function('require','module','exports',output.outputFiles[0].text)(require,module,module.exports);
  compiled=module.exports.draw;return compiled;
}

function setup(role,modules,query=''){
  return globalThis.auditNav={session:{role,principalRole:role,employee:{role,status:'active',allowed_modules:modules},allowedModules:modules},phone:false,query};
}

test('the accounting overview opens six dated reports on desktop and mobile and restores the register period on return',async()=>{
  const draw=await renderer(),f=setup('admin',['accounting','expenses']);
  try{
    for(const phone of [false,true]){
      f.phone=phone;f.query='';
      draw();assert.deepEqual([f.picker.from,f.picker.to],['2027-01-01','2027-01-02']);
      f.picker.onChange({from:'2026-11-01',to:'2026-11-30'});
      const html=draw(),range='from=2026-11-01&amp;to=2026-11-30';
      for(const path of ['/accounting/statements?tab=pnl&amp;','/accounting/statements?tab=balance&amp;',
        '/accounting/statements?tab=cashflow&amp;','/accounting/trial-balance?','/accounting/ledger?','/accounting?tab=journals&amp;']){
        assert.ok(html.includes('href="'+path+range+'"'),path);
      }
      assert.doesNotMatch(html,/data-panel=/);
      f.query='tab=journals&from=2026-11-01&to=2026-11-30&q=JV';
      assert.match(draw(),/data-panel="JournalRegister" data-readonly="false"/);
      f.back();assert.equal(f.destination,'/accounting?from=2026-11-01&to=2026-11-30');
      f.query=f.destination.split('?')[1];draw('fr');assert.equal(f.picker.from,'2026-11-01');
    }
  }finally{delete globalThis.auditNav;}
});

test('management can reach review reports and its read-only journal register without GM controls or unrelated modules',async()=>{
  const draw=await renderer(),f=setup('production_manager',['accounting']);
  try{
    for(const phone of [false,true]){
      f.phone=phone;f.query='';
      const html=draw();
      assert.match(html,/General Ledger/);assert.match(html,/Trial Balance/);
      assert.doesNotMatch(html,/href="\/(?:expenses|accounting\/(?:payments\/new|journals\/new|assets|receivables|payables))|tab=(?:rules|periods)/);
      f.query='tab=journals';assert.match(draw(),/data-panel="JournalRegister" data-readonly="true"/);
      f.query='tab=rules';assert.doesNotMatch(draw(),/data-panel="PostingRulesManager"/);
    }
    f.session.role='cashier';assert.match(draw(),/data-redirect="\/cashier"/);
    f.session.role='production_manager';f.session.allowedModules=[];assert.match(draw(),/data-redirect="\/"/);
  }finally{delete globalThis.auditNav;}
});

test('English and French phones keep the accounting shortcuts and show both the period and all six reports before expanding supporting records',async()=>{
  const draw=await renderer(),f=setup('admin',['accounting','expenses','inventory_adjustments']);
  try{
    f.phone=true;
    for(const [language,title,records] of [['en','Audit review','Supporting records'],['fr','Revue comptable','Pièces justificatives']]){
      const html=draw(language);
      const directory=html.slice(html.indexOf('aria-label="'+title+'"'),html.indexOf(records));
      assert.ok(directory.includes('2027-01-01')&&directory.includes('2027-01-02'));
      assert.equal((directory.match(/<a /g)||[]).length,6);
      for(const path of ['/accounting?tab=accounts','/accounting?tab=journals','/accounting?tab=payments','/accounting?tab=periods',
        '/accounting?tab=rules','/expenses','/accounting/recurring-expenses','/accounting/assets','/accounting/recovery',
        '/accounting/inventory?view=adjustments','/accounting/opening-position','/accounting/journals/new','/accounting/payments/new']){
        assert.ok(html.includes('href="'+path),path);
      }
    }
    f.phone=false;f.session.role=f.session.principalRole='production_manager';f.query='tab=accounts';
    assert.match(draw(),/data-panel="ChartOfAccountsManager"/);
    assert.doesNotMatch(draw(),/href="\/accounting\/journals\/new"/);
  }finally{delete globalThis.auditNav;}
});
