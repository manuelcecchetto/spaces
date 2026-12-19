// Like recall, read only committed entries off the main thread. Keep references separate
// from text: one image can belong to several messages or clips with independent lifetimes.
import { DatabaseSync } from "node:sqlite";
import { parentPort } from "node:worker_threads";
import { execFile } from "node:child_process";
import { constants, openSync, closeSync, readFileSync, fstatSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { HOME, STORAGE } from "./home.ts";
import { vision, type Origin, type Request } from "./image-search.ts";

const store = new DatabaseSync(STORAGE,{readOnly:true});
const db = new DatabaseSync(join(HOME,"image-text.sqlite"));
db.exec(`PRAGMA secure_delete=ON;
	CREATE TABLE IF NOT EXISTS refs(entry INTEGER,chat INTEGER,src TEXT,PRIMARY KEY(entry,src));
	CREATE TABLE IF NOT EXISTS images(src TEXT PRIMARY KEY,stamp TEXT,body TEXT,words TEXT);
	CREATE TABLE IF NOT EXISTS cursor(id INTEGER);
	INSERT INTO cursor SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM cursor);`);
const mark = db.prepare("SELECT id FROM cursor");
const insert = db.prepare("INSERT OR IGNORE INTO refs VALUES(?,?,?)");
const reset = db.prepare("DELETE FROM refs WHERE chat=?");
const read = store.prepare("SELECT id, conversation_id AS chat, record FROM entries WHERE id>? ORDER BY id LIMIT 128");
const valid = (src:string)=>/^uploads\/[^./\\\0][^/\\\0]*\.(png|jpe?g|gif|webp|bmp|tiff?)$/i.test(src) && src.startsWith("uploads/");

// Match files.keepPicture's content address; don't materialize new copies from old tool output.
function references(row:{id:number;chat:number;record:string}) {
	let r;
	try { r = JSON.parse(row.record); } catch { return; }
	if (!r) return;
	if (r.kind==="pi.reset") reset.run(row.chat);
	const add = (src:string)=>{ if (typeof src==="string" && valid(src)) insert.run(row.id,row.chat,src); };
	if (r.kind==="app.said" && Array.isArray(r.data?.files)) r.data.files.forEach(add);
	const content = r.model?.[0]?.content;
	if (r.kind==="pi.tool-result" && Array.isArray(content)) for (const part of content) {
		if (part?.type!=="image" || typeof part.data!=="string") continue;
		const ext = new Map([["image/png","png"],["image/jpeg","jpg"],["image/gif","gif"],["image/webp","webp"]]).get(part.mimeType);
		if (ext) add("uploads/shown-"+createHash("sha1").update(Buffer.from(part.data,"base64")).digest("hex").slice(0,16)+"."+ext);
	}
}
function advance() {
	const rows = read.all(Number(mark.get()!.id)) as {id:number;chat:number;record:string}[];
	if (!rows.length) return false;
	db.exec("BEGIN");
	try {
		for (const row of rows) references(row);
		db.prepare("UPDATE cursor SET id=?").run(rows.at(-1)!.id);
		db.exec("COMMIT");
	} catch(e) { db.exec("ROLLBACK"); throw e; }
	return rows.length===128;
}

type Line = {text:string;x:number;y:number;w:number;h:number};
type Body = {width:number;height:number;lines:Line[]};
const fold = (s:string)=>s.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/\s+/g," ").trim();
const version = (src:string)=>{
	try {
		const s = lstatSync(join(HOME,src));
		if (s.isFile() && s.size<=64*1024*1024) return [s.ino,s.ctimeMs,s.size].join(":");
	} catch { /* removed */ }
};
function recognize(src:string):Promise<Body> {
	return new Promise((resolve,reject)=>{
		const fd = openSync(join(HOME,src),constants.O_RDONLY|constants.O_NOFOLLOW);
		let bytes;
		try {
			if (!fstatSync(fd).isFile()) throw Error();
			bytes = readFileSync(fd);
		} finally { closeSync(fd); }
		const child = execFile(vision,[],{timeout:30000,maxBuffer:4*1024*1024},(error,out)=>{
			if (error) return reject(error);
			try { resolve(JSON.parse(out)); } catch(e) { reject(e); }
		});
		child.stdin!.on("error",()=>{}).end(bytes);
	});
}
const lookup = db.prepare("SELECT body FROM images WHERE src=? AND stamp=?");
const save = db.prepare("INSERT OR REPLACE INTO images VALUES(?,?,?,?)");
const forget = db.prepare("DELETE FROM images WHERE src=?");
let live = new Map<string,Origin[]>();
let stamps = new Map<string,string>();
let scope:Request["scope"] = {clips:[],chats:[]};
let scanning = false;
let busy = false;
let queue:string[] = [];
const failed = new Map<string,number>();
async function pump() {
	if (busy) return;
	busy = true;
	try {
		while (queue.length) {
			const src = queue.pop()!;
			const stamp = stamps.get(src);
			if (!stamp || lookup.get(src,stamp) || (failed.get(src)??0)>Date.now()) continue;
			try {
				const body = await recognize(src);
				if (stamps.get(src)===stamp && version(src)===stamp) {
					save.run(src,stamp,JSON.stringify(body),fold(body.lines.map(l=>l.text).join(" ")));
					failed.delete(src);
				}
			} catch { failed.set(src,Date.now()+60000); }
		}
	} finally { busy = false; }
}
function reconcile() {
	live = new Map();
	stamps = new Map();
	function add(src:string,origin:Origin) {
		if (!valid(src)) return;
		const stamp = version(src);
		if (!stamp) return;
		stamps.set(src,stamp);
		if (!live.has(src)) live.set(src,[]);
		live.get(src)!.push(origin);
	}
	for (const clip of scope.clips) add(clip.src!,clip);
	const chats = new Map(scope.chats.map(c=>[c.chat,c]));
	// Until the cursor catches up a later reset could still hide an older message.
	if (!scanning) for (const {chat,src} of db.prepare("SELECT DISTINCT chat,src FROM refs").all()) {
		const origin = chats.get(Number(chat));
		if (origin) add(String(src),origin);
	}
	const missing = new Set(stamps.keys());
	for (const {src,stamp} of db.prepare("SELECT src,stamp FROM images").all()) {
		if (stamps.get(String(src))===stamp) missing.delete(String(src));
		else if (!scanning) forget.run(src);
	}
	queue = [...missing];
	void pump();
}
function catchUp() {
	scanning = advance();
	if (scanning) setImmediate(()=>{ try { catchUp(); } catch { scanning=false; } });
	else reconcile();
}
function search(query:string) {
	const q = fold(query);
	const results = [];
	if (q) for (const row of db.prepare("SELECT src,body FROM images WHERE instr(words,?)>0 ORDER BY rowid DESC").iterate(q)) {
		const src = String(row.src);
		const body:Body = JSON.parse(String(row.body));
		let offset = 0;
		const start = fold(body.lines.map(l=>l.text).join(" ")).indexOf(q);
		const boxes = body.lines.filter(l=>{
			const at = offset;
			offset += fold(l.text).length+1;
			return at<start+q.length && offset-1>start;
		});
		for (const origin of live.get(src)??[]) results.push({...origin,src,width:body.width,height:body.height,boxes});
	}
	return {results,indexing:scanning || busy};
}
parentPort!.on("message",({id,scope:next,query,src}:Request)=>{
	try {
		scope = next;
		if (!scanning) catchUp();
		if (scanning) reconcile();
		let value;
		if (src!==undefined) {
			const stamp = stamps.get(src);
			const row = stamp && lookup.get(src,stamp);
			value = row ? JSON.parse(String(row.body)) : null;
		} else value = query===undefined ? null : search(query);
		parentPort!.postMessage({id,value});
	} catch { parentPort!.postMessage({id,error:"Could not read the image index"}); }
});
