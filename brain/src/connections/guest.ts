// Like the relay preview, this VM has no native imports. Never fall back to Node module loading.
import { workerData as task, parentPort } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tree } from "./tree.ts";
import { posix } from "node:path";
import { QuickJS, EvalFlags } from "quickjs-wasi";
// The space's own page(), card(), item(), etc. run unmodified. Keep just their layout calls, never their closures.
const elements = `
  export class View {}
  export function div() {
    const children = [], layout = [];
    const node = new Proxy({
      toJSON: () => ({ children, layout }),
      on_click(fn) { layout.push(["action", actions.push(fn)-1]); return node; },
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
  export const Input = { new: () => div() };
  export const PathBuilder = {}, Popover = {}, ShimmerText = {}, Spinner = {};
`;
const modules: Record<string, string> = {
	"gpui-kit": elements,
	"gpui-base": 'export * from "gpui-kit";',
	"gpui-component": 'export * from "gpui-kit";',
	os: 'export const platform = () => "web";',
	host: `export const phone = () => null, photos = () => null, theme = () => {}, reducedMotion = () => true;`,
	bus: "export const post = () => {}, after = () => new Promise(() => {});",
	crypto: "export const randomUUID = () => input.ids.pop();",
	brain: `export async function call(method,p) {
    if(method==='watch') {
      const key=p.topic.startsWith('data/') ? p.topic.slice(5) : '';
      if(!p.rev) return {rev:1,value:input.values[key] ?? null};
      return new Promise(resolve=>{if(p.rev===1 && globalThis.changes) changes.push([key,resolve])});
    }
    if(!Object.hasOwn(input.values,p.key)) throw Error('Outside manifest');
    const v=input.values[p.key];
    if(method==='data.get') return v;
    if(!globalThis.clicked) throw Error('No action');
    let result=null;
    if(method==='data.set') input.values[p.key]=p.value;
    else if(method==='data.add') {
      input.values[p.key]=[...(v??[]),...p.records];
      result=input.values[p.key].length;
    } else if(method==='data.edit') {
      const byId=new Map([p.edits].flat().map(edit=>[edit.id,edit]));
      const next=[];
      result=0;
      for(const row of v??[]) {
        const edit=typeof row?.id==='string' && byId.get(row.id);
        if(!edit){next.push(row);continue;}
        if(edit.remove){result++;continue;}
        const changed={...row};
        for(const [k,val] of Object.entries(edit.set??{})) {
          if(k==='id') continue;
          if(val===null) delete changed[k]; else changed[k]=val;
        }
        if(JSON.stringify(changed)!==JSON.stringify(row)) result++;
        next.push(changed);
      }
      if(result) input.values[p.key]=next;
    } else throw Error('Unsupported operation');
    globalThis.dirty?.add(p.key);
    return result;
  }`,
};
const deadline = Date.now() + 550;
const vm = await QuickJS.create({
	wasm: readFileSync(new URL(import.meta.resolve("quickjs-wasi/quickjs.wasm"))),
	memoryLimit: 20 * 1024 * 1024,
	interruptHandler: () => Date.now() > deadline,
	// For a bound click, reproduce the draw including its clock and random sequence.
	// Never freeze the outer worker deadline or the authority clock.
	wasi: task.inspection || task.live ? memory => ({
		clock_time_get(_id, _precision, ptr) {
			new DataView(memory.buffer).setBigUint64(ptr, BigInt((task.inspection ?? task.live).asOf) * 1000000n, true);
			return 0;
		},
	}) : undefined,
	timezoneOffset: task.inspection || task.live ? 0 : undefined,
	moduleLoader: {
		normalize: (base, spec) => (spec.startsWith(".") ? posix.join(posix.dirname(base), spec) : spec),
		load: (name) => {
			for (const files of [modules, task.files]) if (Object.hasOwn(files, name)) return files[name];
			throw Error("Missing module");
		},
	},
});
function run(source: string, mod = false) {
	const value = vm.evalCode(source, "entry.js", mod ? EvalFlags.TYPE_MODULE : 0);
	try {
		return value.isString ? value.toString() : "";
	} finally {
		value.dispose();
	}
}
run(`globalThis.input=JSON.parse(${JSON.stringify(JSON.stringify(task.input))});globalThis.actions=[];
 globalThis.window={viewport_size:()=>({width:740,height:900}),localStorage:{getItem:()=>null},measure_text:s=>({width:s.length*7})};`);
// One click, one batch of data notifications, one redraw in the same VM. A
// changed tree cannot silently reinterpret an index from a previous draw.
function replay(layout: string, { binding, asOf, preview }: { binding:string; asOf:number; preview?:string }) {
	if (layout.length > 400000) throw Error("View too large");
	const stamp = createHash("sha256").update(`${binding}:${asOf}:`).update(layout).digest("hex");
	let selected: number | undefined;
	const before = tree(JSON.parse(layout), (index, position) => {
		const key = asOf + "." + createHash("sha256").update(`${stamp}:${position}:${index}`).digest("hex");
		if (preview === key) selected = index;
		return task.live ? `${task.live.nonce}.${key}` : key;
	}, !!task.live);
	if (preview === undefined) {
		if (!task.live) return JSON.stringify(before);
		const spec = run("JSON.stringify(globalThis.sharedList)");
		if (spec.length > 1024) throw Error("Invalid list");
		return JSON.stringify({ tree: before, spec: spec ? JSON.parse(spec) : undefined });
	}
	if (selected === undefined) throw Error("Changed preview");
	// Keep the actual promise handle in the worker, not a flag in the view.
	const action = vm.evalCode(`globalThis.clicked=true;(async()=>actions[${selected}]({},cx))()`);
	try {
		vm.executePendingJobs();
		if (!action.isPromise || action.promiseState !== 1) throw Error("Incomplete action");
	} finally {
		action.dispose();
	}
	// A live evaluation returns only the edited manifest. No preview will ever reach this branch.
	if (task.live) return run("JSON.stringify(input.values)");
	run(`for(const [key,resolve] of changes) if(dirty.has(key)) resolve({rev:2,value:input.values[key]??null});`);
	vm.executePendingJobs();
	const after = run("globalThis.actions=[];draw()");
	if (after.length > 400000) throw Error("View too large");
	return JSON.stringify(tree(JSON.parse(after), () => undefined));
}
if (task.job) {
	run(`globalThis.answer=(${task.job})(input);`);
	parentPort!.postMessage(run("JSON.stringify(answer)"));
} else {
	if (task.inspection) run("globalThis.changes=[];globalThis.dirty=new Set()");
	run(
		`import Screen, * as screen from ${JSON.stringify(task.entry)};
 import * as theme from 'theme.js';
 theme.wear?.([screen.theme]);
 globalThis.cx={theme:()=>({is_dark:input.dark}),notify(){},spawn(fn){fn(cx);return {cancel(){}}}};
 globalThis.sharedList=screen.sharedList; const view=new Screen();view.init?.({},cx);globalThis.draw=()=>JSON.stringify(view.render(cx));`,
		true,
	);
	vm.executePendingJobs();
	const layout = run("draw()");
	if (task.inspection || task.live) {
		parentPort!.postMessage(replay(layout, task.inspection ?? task.live));
	} else parentPort!.postMessage(layout);
}
