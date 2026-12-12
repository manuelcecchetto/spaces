// Run the actual preview interpreter. These are the same untrusted strings a visitor receives after decryption,
// never modules in the test's (or the page's) own realm.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';

const wasmBinary = readFileSync(new URL(import.meta.resolve('@jitl/quickjs-wasmfile-release-sync/wasm'))).buffer;
async function draw(files, options = {}) {
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    globalThis.self = { postMessage: value => parentPort.postMessage(value), close() {} };
    import(workerData.worker).then(() => self.onmessage({ data: workerData.input }));
  `, { eval: true, workerData: {
    worker: new URL('../web/preview-worker.js', import.meta.url).href,
    input: { wasmBinary, space: 'sample', files: { 'theme.js': 'export const wear = () => {};', ...files }, topics: {}, size: { width: 390, height: 844 }, ...options },
  } });
  try {
    const [result] = await once(worker, 'message', { signal: AbortSignal.timeout(6000) });
    return JSON.parse(result);
  } finally { await worker.terminate(); }
}

const file = path => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const seed = Object.fromEntries(['theme', 'ui', 'motion', 'parts', 'lib/bus', 'lib/brain', 'lib/format', 'lib/turns', 'lib/chat-actions'].map(name => [`${name}.js`, file(`seed/${name}.js`)]));
const words = tree => typeof tree === 'string' ? [tree] : tree.children.flatMap(words);

test('the actual space picks the words, order and groups, not a dump of topic records', async () => {
  const tree = await draw({ ...seed, 'spaces/groceries/main.js': file('examples/groceries/main.js') }, {
    space: 'groceries', topics: {
      'data/groceries/items': [{ id: 'a', name: 'Tea', done: true }, { id: 'b', name: '<b>Pears</b>', note: 'hidden' }],
      'data/other/list': [{ name: 'hidden' }],
    },
  });
  assert.deepEqual(words(tree), ['Groceries', 'To buy', '1 thing', '<b>Pears</b>', 'Add oat milk, eggs…', 'In the basket', 'Clear', 'Tea']);
});

test('a page sees its own record, not another one or the browser', async () => {
  const tree = await draw({ 'spaces/sample/pages/entry.js': `
    import { div } from 'gpui-kit';
    export default class {
      init({id}) { this.id = id; }
      render() { return div().child(this.id).child([typeof fetch, typeof document, typeof process, typeof location, typeof postMessage].join(' ')); }
    }` }, { page: 'entry', id: 'selected' });
  assert.deepEqual(words(tree), ['selected', 'undefined undefined undefined undefined undefined']);
});

test('no preview on unsupported imports, errors, a loop or excessive output', async () => {
  for (const source of ["import 'node:fs'", "throw Error('no')", 'for (;;) {}', `export default class { render() { return 'x'.repeat(600000); } }`]) {
    assert.equal(await draw({ 'spaces/sample/main.js': source }), null);
  }
});
