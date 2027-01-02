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
      export const useBack=to=>()=>{globalThis.auditNav.destination=to;};
      export const useSearchParams=()=>{const f=globalThis.auditNav;return [new URLSearchParams(f.query),value=>{
        const next=typeof value==='function'?value(new URLSearchParams(f.query)):value;
        f.query=new URLSearchParams(next).toString();
      }];};`,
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
    import Accounting from './src/views/Accounting';import AuditReview from './src/views/AccountingAuditReview';
    import {setLanguage} from './src/lib/i18n';
    export const draw=(lang='en',audit=false)=>{setLanguage(lang);return renderToStaticMarkup(audit?<AuditReview/>:<Accounting/>);};`,resolveDir:process.cwd(),loader:'jsx'},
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

const auditPath='/accounting/audit-review';
const modules=['accounting','expenses','inventory_adjustments'];

function links(html){
  return [...html.matchAll(/href="([^"]+)"/g)].map(match=>new URL(match[1].replaceAll('&amp;','&'),'https://erp.test'));
}
function hasAuditLink(html){return links(html).some(url=>url.pathname===auditPath);}

test('daily accounting opens the chart on desktop and balances and shortcuts on the phone',async()=>{
  const draw=await renderer(),f=setup('admin',modules);
  try{
    const desktop=draw();
    assert.match(desktop,/data-panel="ChartOfAccountsManager"/);
    for(const label of ['New Journal','Confirm Customer Receipt','Journal Entries','Payments','Periods','Posting Rules','Financial reports']){
      assert.ok(desktop.includes(label),label);
    }
    assert.ok(hasAuditLink(desktop));
    assert.equal(f.picker,undefined);
    for(const [tab,panel] of [['accounts','ChartOfAccountsManager'],['journals','JournalRegister'],['payments','PaymentRegister'],['periods','PeriodsManager'],['rules','PostingRulesManager']]){
      f.query='tab='+tab;assert.ok(draw().includes('data-panel="'+panel+'"'),tab);
    }
    f.phone=true;f.query='';
    const phone=draw();
    for(const label of ['Net profit / loss','Treasury','Payables','Receivables','Quick access','New Journal','Confirm Customer Receipt','To review']){
      assert.ok(phone.includes(label),label);
    }
    assert.ok(phone.indexOf('Net profit / loss')<phone.indexOf('Quick access'));
    assert.ok(hasAuditLink(phone));assert.equal(f.picker,undefined);
    assert.doesNotMatch(phone,/data-panel=/);
    assert.ok(hasAuditLink(draw('fr')));
  }finally{delete globalThis.auditNav;}
});

test('delegated accounting access keeps the daily register actions and never offers the administrator audit workspace',async()=>{
  const draw=await renderer(),f=setup('warehouse_manager',modules);
  f.session.role='admin';f.session.employee.full_access_modules=['accounting'];
  try{
    for(const phone of [false,true]){
      f.phone=phone;f.query='';
      const home=draw();assert.equal(hasAuditLink(home),false);assert.match(home,/New Journal/);
      f.query='tab=journals';assert.match(draw(),/data-panel="JournalRegister" data-readonly="false"/);
      f.query='';assert.equal(f.picker,undefined);
      assert.doesNotMatch(draw('en',true),/Review period|Books and journals/);
    }
  }finally{delete globalThis.auditNav;}
});

test('management keeps its read-only chart, journals and reports; existing role and module restrictions still apply',async()=>{
  const draw=await renderer(),f=setup('production_manager',['accounting']);
  try{
    for(const phone of [false,true]){
      f.phone=phone;f.query='';
      const home=draw();
      assert.equal(hasAuditLink(home),false);
      assert.match(home,/Financial (?:[Ss]tatements|reports)/);
      assert.doesNotMatch(home,/New Journal|Confirm Customer Receipt|Posting Rules/);
      f.query='tab=accounts';assert.match(draw(),/data-panel="ChartOfAccountsManager"/);
      f.query='tab=journals';assert.match(draw(),/data-panel="JournalRegister" data-readonly="true"/);
      f.query='tab=rules';assert.doesNotMatch(draw(),/data-panel="PostingRulesManager"/);
    }
    f.session.role=f.session.principalRole='cashier';assert.match(draw(),/data-redirect="\/cashier"/);
    f.session.role=f.session.principalRole='production_manager';f.session.allowedModules=[];assert.match(draw(),/data-redirect="\/"/);
  }finally{delete globalThis.auditNav;}
});

test('admin audit opens the six reports for the selected period in English and French and retains its return point',async()=>{
  const draw=await renderer(),f=setup('admin',modules);
  try{
    for(const phone of [false,true]){
      f.phone=phone;f.query='';
      draw('en',true);assert.deepEqual([f.picker.from,f.picker.to],['2027-01-01','2027-01-02']);
      f.picker.onChange({from:'2026-11-01',to:'2026-11-30'});
      for(const lang of ['en','fr']){
        const html=draw(lang,true);
        assert.ok(html.includes(lang==='fr'?'Revue comptable':'Audit review'));
        const destinations=links(html);
        for(const [path,tab] of [['/accounting/statements','pnl'],['/accounting/statements','balance'],['/accounting/statements','cashflow'],['/accounting/trial-balance',null],['/accounting/ledger',null],['/accounting','journals']]){
          const report=destinations.find(url=>url.pathname===path&&url.searchParams.get('tab')===tab);
          assert.ok(report,path+' '+tab);
          assert.equal(report.searchParams.get('from'),'2026-11-01');assert.equal(report.searchParams.get('to'),'2026-11-30');
          assert.equal(report.searchParams.get('review'),'audit');
          if(tab==='journals')f.journals=report;
        }
      }
      f.query=f.journals.searchParams.toString();const register=draw();
      assert.match(register,/data-panel="JournalRegister"/);
      const target=links(register).find(url=>url.pathname===auditPath&&url.searchParams.get('from')==='2026-11-01');
      if(target)assert.equal(target.searchParams.get('to'),'2026-11-30');
      else{
        assert.equal(typeof f.back,'function');f.back();const back=new URL(f.destination,'https://erp.test');
        assert.equal(back.pathname,auditPath);assert.equal(back.searchParams.get('from'),'2026-11-01');assert.equal(back.searchParams.get('to'),'2026-11-30');
      }
    }
  }finally{delete globalThis.auditNav;}
});
