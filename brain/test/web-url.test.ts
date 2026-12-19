import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cites,pageKey} from '../src/web-url.ts';

test('page identity keeps queries and paths, ignores anchors, rejects credentials',()=>{
	const key = pageKey('https://Example.org:443/a?q=1#title')!;
	assert.equal(key,'https://example.org/a?q=1');
	for (const other of ['https://example.org/a?q=11','https://example.org/a','https://example.org/a?q=1&b=2','http://example.org/a?q=1']) assert.ok(!cites(other,key));
	for (const invalid of ['file:///private','https://user:pass@localhost','javascript:void(0)',null]) assert.equal(pageKey(invalid),undefined);
	assert.ok(cites('See [the page](https://example.org/a?q=1).',key));
	assert.ok(cites('See https://example.org/a?q=1#notes',key));
});

import {mkdirSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {webReferences} from '../src/web-references.ts';
import type {ChatStore} from '../src/chats.ts';
import type {Json} from '../src/rpc.ts';

test('only eligible local records; no enumeration of connected, opted-out or mirrored data',async()=>{
	const root=mkdtempSync(join(tmpdir(),'citations-'));
	try {
		const url='https://example.org/decision';
		const data: Record<string,Json>={'shares/list':[{keys:['public/web-clips']}]};
		for (const id of ['local','linked-abc','shared','private','public','ordinary']) {
			mkdirSync(join(root,id,'pages'),{recursive:true});
			writeFileSync(join(root,id,'main.js'),'export const name = "Notes";');
			writeFileSync(join(root,id,'pages','note.js'),'');
			if (id!=='ordinary') writeFileSync(join(root,id,'capture.json'),id==='private'?' {"accept":[]}':'{"references":true,"conversations":true}');
			data[id+'/web-references']=[{id:'one',url,text:'Keep the pause',page:'note',secret:'ignored'},{id:'two',url,text:'invalid',page:'../main'}];
		}
		const chats = {citations:async (_:string,spaces:Map<string,string>)=>{
			assert.deepEqual([...spaces.keys()],['local']);
			return [];
		}} as unknown as ChatStore;
		const result=await webReferences(root,url,chats,async key=>{
			assert.ok(['shares/list','local/web-references'].includes(key));
			return data[key]!;
		},Object.keys(data));
		assert.deepEqual(result,[{space:'local',name:'Notes',kind:'reference',id:'one',text:'Keep the pause',page:'note',note:''}]);
	} finally { rmSync(root,{recursive:true,force:true}); }
});
