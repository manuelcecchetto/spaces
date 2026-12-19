import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatStore } from './chats.ts';
import type { Json } from './rpc.ts';
import { pageKey } from './web-url.ts';

const kinds = ['text','image','area'];
export function destinations(spaces: string) {
	const list = [];
	for (const dir of readdirSync(spaces,{withFileTypes:true})) {
		const id = dir.name;
		if (!dir.isDirectory() || !/^[a-z0-9-]+$/.test(id) || id.startsWith('linked-') || id==='shared') continue;
		const path = join(spaces,id,'capture.json');
		try {
			const source = readFileSync(join(spaces,id,'main.js'),'utf8');
			const name = source.match(/^export const name = ["']([^"'\n]+)["']/m)?.[1] || id;
			const {accept=kinds, tag='', requireNote=false, conversations=false, references=false} = existsSync(path) ? JSON.parse(readFileSync(path,'utf8')) : {};
			if (!Array.isArray(accept) || !accept.every(k=>kinds.includes(k)) || !accept.length ||
				typeof tag!=='string' || typeof requireNote!=='boolean') continue;
			list.push({id,name,accept,tag,requireNote, conversations: conversations === true, references: references === true});
		} catch { /* Missing view or invalid rules: do not offer this destination. */ }
	}
	return list.sort((a,b)=>a.name.localeCompare(b.name));
}

export async function sharedKeys(get: (key:string)=>Promise<Json>) {
	const links = await get('shares/list') ?? [];
	if (!Array.isArray(links)) throw Error('Cannot check live links');
	return new Set(links.flatMap(link => {
		if (!link || typeof link !== 'object' || Array.isArray(link) || !Array.isArray(link.keys)) throw Error('Invalid link');
		return link.revoked ? [] : link.keys;
	}));
}

// A projection, not a history table. Only explicit contributions from still-local sources.
export async function webReferences(spaces: string, raw: string, chats: ChatStore, get: (key:string)=>Promise<Json>, keys: string[]) {
	const url = pageKey(raw);
	if (!url) throw Error('Expected a page URL');
	const shared = await sharedKeys(get);
	const sources = destinations(spaces).filter(s=>!shared.has(s.id+'/web-clips'));
	const results: Record<string,Json>[] = [];
	const available = new Set(keys);
	for (const s of sources) {
		for (const collection of s.references ? ['web-clips','web-references'] : ['web-clips']) {
			const key = s.id+'/'+collection;
			if (!available.has(key) || shared.has(key)) continue;
			const rows = await get(key);
			if (!Array.isArray(rows)) continue;
			for (const row of rows) {
				if (!row || typeof row !== 'object' || Array.isArray(row) || pageKey(row.url)!==url || typeof row.id!=='string' || !row.id) continue;
				const clip = collection==='web-clips';
				if (clip && !s.accept.includes(row.kind)) continue;
				const page = !clip && typeof row.page==='string' && /^[a-z0-9-]+$/.test(row.page) && existsSync(join(spaces,s.id,'pages',row.page+'.js')) ? row.page : null;
				if (!clip && !page) continue;
				const text = clip ? row.kind==='text' ? row.material : row.kind==='image' ? 'Image' : 'Rectangle' : row.text;
				if (typeof text!=='string') continue;
				results.push({space:s.id,name:s.name,id:row.id,kind:clip?'clip':'reference',page,text:[...text].slice(0,320).join(''),note:typeof row.note==='string'?row.note.slice(0,500):''});
			}
		}
	}
	const allowed = new Map(sources.filter(s=>s.conversations).map(s=>[s.id,s.name]));
	if (allowed.size) for (const {chat,space,title} of await chats.citations(url,allowed))
		results.push({space,name:allowed.get(space)!,kind:'conversation',id:String(chat),text:title});
	return results;
}
