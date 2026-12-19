import { existsSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { Json } from "./rpc.ts";
import { destinations, sharedKeys } from "./web-references.ts";

export type Origin = { name:string; space?:string; chat?:number; id?:string; src?:string; note?:string };
export type Scope = { clips:Origin[]; chats:Origin[] };
export type Request = { scope:Scope; query?:string; src?:string; id:number };
export const vision = join(process.env.SPACES_BIN ?? join(import.meta.dirname, "../../target/bin"), "spaces-vision");

// Rebuild the permission projection on every search, including the second lookup on open.
// Never infer ownership from an upload existing: cancelled sends and deleted clips leave files.
export async function scope(spaces:string, get:(key:string)=>Promise<Json>, keys:string[], conversations:()=>Origin[]):Promise<Scope> {
	const shared = await sharedKeys(get);
	const local = destinations(spaces);
	const clips:Origin[] = [];
	for (const {id:space,name,accept} of local) {
		const key = space+"/web-clips";
		if (!keys.includes(key) || shared.has(key)) continue;
		const rows = await get(key);
		if (!Array.isArray(rows)) continue;
		for (const row of rows) {
			if (!row || typeof row !== "object" || Array.isArray(row) || typeof row.id !== "string" || !row.id ||
				!["image","area"].includes(String(row.kind)) || !accept.includes(row.kind) || typeof row.material !== "string") continue;
			clips.push({space,name,id:row.id,src:row.material,...(typeof row.note==="string" ? {note:row.note} : {})});
		}
	}
	const allowed = new Set(local.map(d=>d.id));
	return {clips,chats:conversations().filter(c=>!c.space || allowed.has(c.space))};
}

export function imageSearch(current:()=>Promise<Scope>) {
	let worker:Worker | undefined, serial = 0;
	const pending = new Map<number,{resolve:(value:Json)=>void;reject:(error:Error)=>void}>();
	let tail = Promise.resolve();
	const enabled = process.platform==="darwin" && existsSync(vision);
	function request(params:{query?:string;src?:string}) {
		if (!enabled) return Promise.reject(Error("Vision is unavailable on this computer"));
		const result = tail.then(async ()=>{
			const scope = await current();
			if (!worker) {
				worker = new Worker(new URL("./image-worker.ts",import.meta.url));
				worker.unref();
				worker.on("message",({id,value,error})=>{
					const waiter = pending.get(id);
					pending.delete(id);
					if (error) waiter?.reject(Error(error)); else waiter?.resolve(value);
				});
				worker.on("error",()=>console.error("Image indexing stopped"));
				worker.on("exit",()=>{
					for (const p of pending.values()) p.reject(Error("Image indexing stopped"));
					pending.clear();
					worker = undefined;
				});
			}
			const id = ++serial;
			return new Promise<Json>((resolve,reject)=>{
				pending.set(id,{resolve,reject});
				worker!.postMessage({id,scope,...params});
			});
		});
		tail = result.then(()=>{},()=>{});
		return result;
	}
	if (enabled) {
		const refresh = ()=>void request({}).catch(()=>console.error("Cannot refresh local image sources"));
		setTimeout(refresh,1500).unref();
		setInterval(refresh,15000).unref();
	}
	return request;
}
