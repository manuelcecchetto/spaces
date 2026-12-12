// A single read-only render in a disposable QuickJS heap. NEVER import a share's JS into the browser/worker.
// Only the share's modules and values go in, only a description of boxes and text comes out. No browser APIs,
// relay, key, storage, timers, event handlers or writes. A view needing more waits for the real renderer instead.
import variant from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant, newVariant, shouldInterruptAfterDeadline } from "quickjs-emscripten-core";

// The space's own page(), card(), item(), etc. run unmodified. Keep just their layout calls, never their closures.
const elements = `
  export class View {}
  export function div() {
    const children = [], layout = [];
    const node = new Proxy({
      toJSON: () => ({ children, layout }),
      child(value) { children.push(value); return node; },
      children(values) { children.push(...values); return node; },
      when(yes, fn) { return yes ? fn(node) : node; },
      map(fn) { return fn(node); },
    }, { get(target, key) {
      if (key in target) return target[key];
      return (v) => {
        if (v == null || typeof v === 'string' || typeof v === 'number') layout.push([key, v]);
        return node;
      };
    } });
    return node;
  }
  export const h_flex = () => div().flex().items_center();
  export const v_flex = () => div().flex().flex_col();
  export const svg = name => div().glyph(name), image = div;
  export const Button = { new: div };
  export const InputState = { new: ({ placeholder } = {}) => ({ placeholder, on() {}, value: () => '' }) };
  export const Input = { new: state => div().flex().items_center().opacity(0.5).child(state?.placeholder ?? '') };
  export const PathBuilder = {}, Popover = {}, ShimmerText = {}, Spinner = {};
`;
const modules = {
  "gpui-kit": elements,
  "gpui-base": 'export * from "gpui-kit";',
  "gpui-component": 'export * from "gpui-kit";',
  os: 'export const platform = () => "web";',
  host: `export const phone = () => null, photos = () => null, theme = () => {}, reducedMotion = () => true;`,
  bus: 'export const post = () => {}, after = () => new Promise(() => {});',
  crypto: 'export function randomUUID() { throw Error("No writes"); }',
  brain: `export async function call(method, params) {
    if (method === 'watch') return params.rev ? new Promise(() => {}) : { value: input.topics[params.topic] ?? null, rev: 1 };
    if (method === 'data.get') return input.topics['data/' + params.key] ?? null;
    throw Error('Read only');
  }`,
};

// Bounded even when a link loops or describes a very large tree. The page also terminates this worker on timeout.
async function render({ files, wasmBinary, ...input }) {
  const js = await newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmBinary }));
  const vm = js.newContext();
  const rt = vm.runtime;
  rt.setMemoryLimit(24 * 1024 * 1024);
  rt.setMaxStackSize(512 * 1024);
  rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 350));
  rt.setModuleLoader(name => {
    if (Object.hasOwn(modules, name)) return modules[name];
    if (Object.hasOwn(files, name) && typeof files[name] === 'string') return files[name];
    throw new Error('Unsupported module');
  });
  const evaluate = (source, type = 'global') => {
    const result = vm.evalCode(source, 'preview.js', { type });
    if (result.error) throw new Error('Unsupported view');
    return result.value;
  };
  evaluate(`globalThis.input = JSON.parse(${JSON.stringify(JSON.stringify(input))});
    globalThis.window = { viewport_size: () => input.size, localStorage: { getItem: () => null },
      measure_text: (label, {size}) => ({ width: [...label].length * size * 0.56 }) };`).dispose();
  const path = `spaces/${input.space}/${input.page ? `pages/${input.page}` : 'main'}.js`;
  evaluate(`import Screen, * as screen from ${JSON.stringify(path)};
    import * as theme from 'theme.js';
    theme.wear?.([screen.theme]);
    const cx = { theme: () => ({ is_dark: input.dark }), notify() {}, spawn(fn) { fn(cx); return { cancel() {} }; } };
    const view = new Screen();
    view.init?.(input.id == null ? {} : {id:input.id}, cx);
    globalThis.layout = () => JSON.stringify(view.render(cx));`, 'module').dispose();
  // Resolve the initial data.follow reads; each second watch stays pending forever.
  const jobs = rt.executePendingJobs(256);
  if (jobs.error || jobs.value === 256) throw new Error('View not ready');
  const tree = evaluate('layout()');
  if (vm.typeof(tree) !== 'string') throw new Error('No layout');
  const text = vm.getString(tree);
  return text.length <= 512 * 1024 ? text : null;
}

self.onmessage = async ({ data }) => {
  try { self.postMessage(await render(data)); }
  catch { self.postMessage(null); }
  self.close();
};
