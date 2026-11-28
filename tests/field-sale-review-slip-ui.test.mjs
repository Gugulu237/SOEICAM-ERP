import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {hookRuntime} from './helpers/commercial-ui.mjs';

const require = createRequire(import.meta.url);
const runtimeKey = '__fieldSaleSlipReview';
const rt = 'globalThis.' + runtimeKey;

async function reviewRenderer() {
  const mocks = {
    '@/api/erpClient': `export const erp={entities:{FieldSale:{get:async id=>${rt}.sales.find(sale=>sale.id===id)},FieldSaleLine:{}}};`,
    '@/lib/field-pos': `export const readAll=async entity=>entity.get?${rt}.sales:[];`,
    '@/lib/router': `export const useParams=()=>({id:${rt}.id}),useSearchParams=()=>[new URLSearchParams()],useNavigate=()=>()=>{},Link=()=>null;`,
    '@/lib/field-ops': `export const SALE_STATUS={},PAYMENT_LABEL={},errorMessage=e=>e.message,invokeFieldOps=async body=>{ ${rt}.writes.push(body); return {data:{journalNumber:'JV-1'}}; };`,
    '@/components/ui/use-toast': 'export const useToast=()=>({toast:()=>{}});',
    '@/components/ui/input': `export const Input=props=>{ ${rt}.reason=props;return null; };`,
    '@/components/ui/button': `import React from 'react'; export const Button=({children,...props})=>{${rt}.capture('button',props,children);return React.createElement('button',props,children);};`,
    '@/components/field/ReceiptUploader': `export default props=>{ ${rt}.uploader=props;return null; };`,
    '@/components/shared/PageHeader': 'export default ()=>null;',
    '@/components/field/StatusPill': 'export default ()=>null;',
    '@/components/field/ProposedJournal': 'export default ()=>null;',
    '@/components/sales/SaleSlipPhotos': 'export default ()=>null;',
    '@/components/sales/SaleReversalDialog': 'export default ()=>null;',
    '@/components/sales/SaleCorrectionChooser': 'export const ReversedSaleGuidance=()=>null;',
  };
  const result = await build({stdin:{contents:`
    import React from 'react';
    import {renderToStaticMarkup} from 'react-dom/server';
    import Review from './src/views/FieldSaleReview.jsx';
    export const render=()=>renderToStaticMarkup(React.createElement(Review));`,resolveDir:process.cwd(),loader:'jsx'},
  bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'field-slip-review',setup(b) {
    b.onResolve({filter:/^react$/}, args=>args.importer.endsWith('FieldSaleReview.jsx')?{path:'review',namespace:'hooks'}:undefined);
    b.onLoad({filter:/.*/,namespace:'hooks'},()=>({contents:`import React from ${JSON.stringify(require.resolve('react'))};export default React;
      export const useState=v=>${rt}.state('review',v),useRef=v=>${rt}.ref('review',v),useEffect=(fn,deps)=>${rt}.effect('review',fn,deps);`,resolveDir:process.cwd()}));
    b.onResolve({filter:/^@\//},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'leaf'}:undefined);
    b.onLoad({filter:/.*/,namespace:'leaf'},args=>({contents:mocks[args.path],resolveDir:process.cwd()}));
  }}]});
  const module={exports:{}};
  new Function('require','module','exports',result.outputFiles[0].text)(require,module,module.exports);
  return module.exports.render;
}

test('field sale review binds a completed slip upload to its selected pending sale and keeps other review decisions available', async t => {
  const render=await reviewRenderer(),runtime=hookRuntime();
  const row=(id,extra={})=>({id,sale_number:id,transaction_date:'2026-11-01',status:'submitted',receipt_reference:'OLD-123',...extra});
  runtime.sales=[row('missing'),row('invalid',{receipt_file_uris:['old-filename.jpg']}),row('saved',{receipt_file_uris:['private/saved']}),
    row('exchange',{supply_kind:'exchange'}),row('posted',{status:'approved_posted'})];
  runtime.writes=[];globalThis[runtimeKey]=runtime;
  t.after(()=>{runtime.cleanup();delete globalThis[runtimeKey];});
  const draw=()=>{runtime.beforeRender();runtime.uploader=null;return render();};
  const open=async id=>{runtime.id=id;draw();await runtime.flush();draw();};
  const button=label=>runtime.buttons.find(b=>b.label===label);
  const approve=()=>button('Approve & post');

  await open('missing');
  assert.equal(runtime.uploader.purpose,'sale-slip');
  assert.equal(approve().disabled,true);
  await approve().onClick();
  assert.deepEqual(runtime.writes,[]);
  runtime.uploader.onBusyChange(true);
  runtime.uploader.onChange(['private/first']);draw();
  assert.equal(approve().disabled,true);
  runtime.uploader.onBusyChange(false);draw();
  assert.equal(approve().disabled,false);

  await open('invalid');
  assert.deepEqual(runtime.uploader.fileUris,[]);
  assert.equal(approve().disabled,true);
  runtime.uploader.onChange(['private/second']);draw();
  await approve().onClick();
  assert.deepEqual(runtime.writes,[{action:'approveSale',saleId:'invalid',reason:undefined,receiptFileUris:['private/second']}]);

  await open('saved');
  assert.equal(approve().disabled,false);
  await approve().onClick();
  assert.deepEqual(runtime.writes.at(-1),{action:'approveSale',saleId:'saved',reason:undefined});

  await open('missing');
  assert.equal(approve().disabled,true);
  for(const [action,label] of [['returnSale','Return for correction'],['rejectSale','Reject']]){
    if(action==='rejectSale'){await open('invalid');await open('missing');}
    assert.equal(button(label).disabled,true);
    runtime.reason.onChange({target:{value:'Receipt unreadable'}});draw();
    assert.equal(button(label).disabled,false);
    await button(label).onClick();
    assert.deepEqual(runtime.writes.at(-1),{action,saleId:'missing',reason:'Receipt unreadable'});
  }

  await open('exchange');
  assert.equal(runtime.uploader,null);assert.equal(approve().disabled,false);
  await open('posted');
  assert.equal(runtime.uploader,null);assert.equal(approve(),undefined);
});
