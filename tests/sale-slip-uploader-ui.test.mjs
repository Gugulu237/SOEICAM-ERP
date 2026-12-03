import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { hookRuntime } from './helpers/commercial-ui.mjs';

const require = createRequire(import.meta.url);
const output = await build({
  stdin: {
    contents: "import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Uploader from './src/components/field/ReceiptUploader.jsx';export const render=props=>renderToStaticMarkup(React.createElement(Uploader,props));",
    resolveDir: process.cwd(),
  },
  format: 'cjs', bundle: true, platform: 'node', write: false,
  plugins: [{ name: 'slip-fixture', setup(builder) {
    builder.onResolve({filter: /^react$/}, args => args.importer.endsWith('/ReceiptUploader.jsx') || args.importer.endsWith('\\ReceiptUploader.jsx') ? {path:'hooks',namespace:'slip'} : undefined);
    builder.onResolve({filter: /^@\/lib\/field-ops$/}, () => ({path:'files',namespace:'slip'}));
    builder.onLoad({filter: /.*/,namespace:'slip'}, args => ({
      contents: args.path === 'files'
        ? 'export const uploadReceipt=(...args)=>globalThis.__slip.upload(...args);export const receiptUrl=async uri=>"/temporary-image/"+uri;'
        : `import React from ${JSON.stringify(require.resolve('react'))};const r=()=>globalThis.__slip;
           export default {...React,createElement:(tag,props,...children)=>{r().capture(tag,props,children);return React.createElement(tag,props,...children);}};
           export const useState=v=>r().state('slip',v),useRef=v=>r().ref('slip',v),useEffect=(fn,deps)=>r().effect('slip',fn,deps);`,
      resolveDir: process.cwd(),
    }));
  }}],
});
const compiled = { exports: {} };
new Function('require','module','exports',output.outputFiles[0].text)(require,compiled,compiled.exports);

test('sales slip capture accepts a camera or gallery photo and keeps completed pages when a later upload needs retry', async () => {
  const state = hookRuntime();
  globalThis.__slip = state;
  const busy = [], attempts = [];
  let offline = true;
  const props = {
    purpose:'sale-slip', fileUris:[], onChange:uris => { props.fileUris=uris; },
    onBusyChange:value => busy.push(value),
  };
  const paint = () => { state.beforeRender(); return compiled.exports.render(props); };
  const gallery = () => state.controls.find(c => c.multiple);
  const select = (input, files) => input.onChange({target:{files, value:'selected'}});
  state.upload = async (file, purpose) => {
    attempts.push([file.name, purpose]);
    if (file.name === 'back' && offline) throw Error('Offline');
    return 'private/' + file.name;
  };
  try {
    const initial = paint(); await state.flush();
    assert.doesNotMatch(initial,/Supply receipt number/);
    assert.equal(state.controls.find(c => c.capture)?.capture,'environment');
    assert.equal(gallery().accept,'image/jpeg,image/png,image/webp');
    for (const file of [{size:200,type:'application/pdf'}, {size:21*1024*1024,type:'image/jpeg'}]) {
      select(gallery(),[file]); assert.match(paint(),/JPEG, PNG or WebP/);
    }
    assert.equal(attempts.length,0);
    select(gallery(),['front','back'].map(name => ({name,type:'image/jpeg',size:1024})));
    paint(); assert.equal(gallery().disabled,true); await state.flush();
    assert.match(paint(),/Offline/);
    assert.deepEqual(props.fileUris,['private/front']);
    offline = false;
    await state.buttons.find(button => button.label === 'Retry').onClick();
    paint(); await state.flush();
    assert.match(paint(),/temporary-image\/private\/back/);
    assert.deepEqual(props.fileUris,['private/front','private/back']);
    assert.deepEqual(attempts,[['front','sale-slip'],['back','sale-slip'],['back','sale-slip']]);
    assert.deepEqual(busy,[true,false,true,false]);
    state.buttons.find(b => b['aria-label'] === 'Remove receipt').onClick();
    assert.deepEqual(props.fileUris,['private/back']);
  } finally { state.cleanup(); delete globalThis.__slip; }
});
