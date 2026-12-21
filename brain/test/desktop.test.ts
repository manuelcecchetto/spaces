// Sealed loopback, disposable source and personal home. To run with the actual
// host checker and a local Linux image set TEST_DESKTOP_HOST, TEST_DESKTOP_IMAGE
// (full image ID) and TEST_DESKTOP_SOCKET. No downloads or account needed.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { mergeFiles, paths } from "../src/projects.ts";
import type { Json } from "../src/rpc.ts";

type Fields = Record<string, Json>;
const run = promisify(execFile);
const source = (name: string) => `import { View, div } from "gpui-kit";
export const name = "${name}";
export const icon = "book";
export default class Books extends View {
  render() { return div().child(name); }
}
`;
const image = process.env.TEST_DESKTOP_IMAGE;
const socket = process.env.TEST_DESKTOP_SOCKET;

test("project paths and binary edits are scoped and atomic", () => {
	const files = [{path:"lib/a",data:"AP8=",executable:false}];
	const project = { files, revision:0, commit:null, mode:"edit" as const };
	const next = mergeFiles(project,["lib/a","lib/b"],[null,files[0]]);
	assert.deepEqual(next.files,[{ ...files[0],path:"lib/b" }]);
	assert.throws(()=>mergeFiles(project,["lib"],[files[0]]),/Conflicting/);
	assert.throws(()=>mergeFiles(project,["bad"],[{data:"!?",executable:false}]));
	assert.throws(()=>mergeFiles(project,["huge"],[{data:"A".repeat(1500000),executable:false}]),/limit/);
	for (const name of ["../out","/outside",".git/config","src/.env","a\\b","a//b"])
		assert.throws(()=>paths([name],1));
	assert.equal(files[0].path,"lib/a");
});

test("desktop offers on a paired source", { timeout: 90000 }, async t => {
	const root = mkdtempSync(join(tmpdir(),"source-offers-"));
	const home = process.env.SPACES_HOME = join(root,"Source");
	const client = join(root,"Personal");
	mkdirSync(home);
	mkdirSync(client);
	process.env.SPACES_HEADLESS = "1";
	const probe = createServer();
	await new Promise<void>(resolve => probe.listen(0,resolve));
	const address = probe.address();
	assert.ok(address && typeof address !== "string");
	process.env.SPACES_REMOTE_PORT = String(address.port);
	await new Promise<void>(resolve => probe.close(() => resolve()));
	const real = process.env.TEST_DESKTOP_HOST;
	const marker = join(root, "checking");
	const pause = join(root, "pause");
	const host = process.env.SPACES_HOST_EXE = join(root,"host.sh");
	writeFileSync(host, `#!/bin/sh
[ "$1" = check-views ] || exit 0
touch "${marker}"
if [ -e "${pause}" ]; then sleep 0.4; fi
if [ -n "$TEST_DESKTOP_HOST" ]; then exec "$TEST_DESKTOP_HOST" "$@"; fi
cd "$2" || exit 1
shift 2
for entry in "$@"; do
 if grep -q 'not valid JS' "$entry"; then
   printf '{"entry":"%s","error":"bad view"}\\n' "$entry"
 else
   printf '{"entry":"%s","error":null}\\n' "$entry"
 fi
done
`, {mode:0o755});
	const { invoke,settled } = await import("../src/rpc.ts");
	const { startShown } = await import("../src/shown.ts");
	const { startRemote } = await import("../src/remote.ts");
	const { startDesktop } = await import("../src/desktop.ts");
	const { ensureApp,publish } = await import("../src/app.ts");
	const { askPaired,closePaired,destination } = await import("../src/paired.ts");
	const { provideStore } = await import("../src/topics.ts");
	provideStore(async () => {});
	await ensureApp();
	const space = "books", path = "spaces/books/main.js", file = join(home,"app",path);
	mkdirSync(join(home,"app","spaces",space));
	writeFileSync(file,source("Before"));
	await publish("Add books",[path]);
	rmSync(marker,{force:true});
	startRemote();
	startShown();
	let stop = startDesktop();
	settled();
	const ids: string[] = [];
	t.after(async () => {
		closePaired();
		for (const id of ids) await invoke("remote.unpair",{id});
		stop();
		rmSync(root,{recursive:true,force:true});
	});
	async function pair(name: string) {
		const pairing = await invoke("remote.pair",{name}) as Fields;
		const device = String(pairing.id);
		ids.push(device);
		const path = join(root,name,"pairing.json");
		mkdirSync(join(root,name));
		const saved = JSON.stringify({id:device,key:pairing.key,port:pairing.port,name,hosts:["127.0.0.1"]});
		writeFileSync(path,saved);
		await invoke("spaces.showOn",{space,device});
		return { device, path, saved, computer:name, stamp:destination(JSON.parse(saved)) };
	}
	const a = await pair("Source Client");
	const target = {computer:a.computer,destination:a.stamp,space};
	const call = async (op:string,p:Fields={}) => {
		try { return await invoke("desktop.request",{...target,op,...p}) as Fields; }
		catch (error) { throw Error(op + " " + (p.request ?? "") + ": " + String(error)); }
	};
	const manage = async (op:string,p:Fields={}) => await invoke("desktop.manage",{op,...p}) as Fields;
	const grant = async (kind:string,params:Fields={}) => (await manage("offer",{kind,model:true,device:a.device,space,...params})).offer;
	assert.deepEqual(await call("offers"),[]);
	assert.equal(((await invoke("desktop.targets",{})) as Fields[])[0].destination,a.stamp);
	const b = await pair("Source Client 2");
	await invoke("spaces.shareAll",{device:b.device,all:true});
	await assert.rejects(askPaired(b.computer,"desktop.manage",{op:"list"}), /another device/);
	await assert.rejects(askPaired(b.computer,"desktop.request",target), /another device/);
	await assert.rejects(call("run",{offer:"absent",request:"x"}), /No current/);
	await assert.rejects(grant("compute",{image:"latest",socket:"/test"}), /pinned/);
	const offer = await grant("view");
	const view = await call("read",{offer});
	assert.equal(view.source,source("Before"));
	await assert.rejects(askPaired(b.computer,"desktop.act",{op:"read",space,offer,device:a.device}), /No current/);
	await assert.rejects(call("run",{offer,request:"no"}), /not offered/);
	await assert.rejects(call("read",{offer,space:"../books"}));
	writeFileSync(a.path,b.saved);
	await assert.rejects(call("read",{offer}),/Pairing changed/);
	assert.deepEqual(await call("offers",{destination:b.stamp}),[]);
	writeFileSync(a.path,a.saved);
	assert.equal((await call("read",{offer})).source,view.source);

	const proposal = async (request:string, code:string, base = view.base) => {
		const draft = await call("propose",{request,source:code,base,offer});
		return {request,offer,digest:draft.digest};
	};
	const edit = await proposal("edit",source("After"));
	assert.equal(((await manage("review",edit)).proposal as Fields).source,source("After"));
	await assert.rejects(call("publish",edit), /Not approved/);
	await assert.rejects(manage("approve",{...edit,digest:"different"}), /exact/);
	await assert.rejects(proposal("edit",source("Other")), /already used/);
	assert.ok(!existsSync(marker),"nothing evaluated before approval");
	const bad = await proposal("invalid","not valid JS");
	await manage("approve",bad);
	assert.equal((await call("publish",bad)).status,"rejected");
	assert.ok(existsSync(marker));
	assert.equal(readFileSync(file,"utf8"),view.source);
	const dirty = await proposal("dirty",source("No"));
	await manage("approve",dirty);
	writeFileSync(file,"local draft");
	assert.equal((await call("publish",dirty)).status,"rejected");
	assert.equal(readFileSync(file,"utf8"),"local draft");
	writeFileSync(file,source("Before"));
	const racing = async (request:string, run:()=>Promise<void>) => {
		const p = await proposal(request,source("Race"));
		await manage("approve",p);
		rmSync(marker,{force:true});
		writeFileSync(pause,"");
		const pending = call("publish",p).catch(e=>({status:String(e)}));
		for(let i=0;i<200 && !existsSync(marker);i++) await sleep(10);
		assert.ok(existsSync(marker));
		await run();
		rmSync(pause);
		return (await pending).status;
	};
	assert.equal(await racing("local",async()=>writeFileSync(file,"local draft")),"rejected");
	assert.equal(readFileSync(file,"utf8"),"local draft");
	writeFileSync(file,source("Before"));
	const stale = await proposal("stale",source("Stale"));
	await manage("approve",stale);
	await manage("approve",edit);
	await assert.rejects(call("publish",{...edit,digest:"wrong"}));
	writeFileSync(join(home,"app","unrelated.txt"),"unfinished");
	// Client runs in a second process with its own home. Lose its connection
	// after dispatch and recover the same receipt over a fresh session.
	mkdirSync(join(root,"Personal Client"));
	writeFileSync(join(root,"Personal Client","pairing.json"),a.saved);
	const invokeThere = async (op:string) => {
		const program = `import { startDesktop } from "${new URL("../src/desktop.ts",import.meta.url)}";
			import { invoke } from "${new URL("../src/rpc.ts",import.meta.url)}";
			import { closePaired } from "${new URL("../src/paired.ts",import.meta.url)}";
			startDesktop();
			console.log(JSON.stringify(await invoke("desktop.request",${JSON.stringify({...target,computer:"Personal Client",op,...edit})})));
			closePaired();`;
		const out = await run(process.execPath,["--input-type=module","-e",program],{env:{...process.env,SPACES_HOME:client},timeout:15000});
		return JSON.parse(out.stdout);
	};
	writeFileSync(pause,"");
	rmSync(marker,{force:true});
	const lost = assert.rejects(call("publish",edit),/closed/);
	for(let i=0;i<300 && !existsSync(marker);i++) await sleep(10);
	assert.ok(existsSync(marker));
	closePaired();
	await lost;
	rmSync(pause);
	let receipt = await invokeThere("receipt");
	for (let i=0;i<50 && ["publishing","committed"].includes(receipt.status);i++) { await sleep(50); receipt = await call("receipt",edit); }
	assert.equal(receipt.status,"live");
	assert.equal(readFileSync(file,"utf8"),source("After"));
	assert.equal(readFileSync(join(home,"live",path),"utf8"),source("After"));
	assert.ok(!existsSync(join(home,"live","unrelated.txt")));
	assert.equal((await call("publish",stale)).status,"rejected");
	await assert.rejects(proposal("old",source("Old")), /Stale/);
	stop();
	stop = startDesktop();
	assert.deepEqual(await invokeThere("publish"),receipt);
	assert.equal((await call("read",{offer})).base,receipt.commit);
	view.base = receipt.commit;
	assert.match(String(await racing("revoke",async()=>{await manage("revoke",{offer});})),/Access changed/);
	assert.equal(readFileSync(file,"utf8"),source("After"));
	const hidden = await grant("view",{model:false});
	assert.equal((await call("read",{offer:hidden})).source,undefined);
	await invoke("spaces.hideFrom",{device:a.device,space});
	await invoke("spaces.showOn",{device:a.device,space});
	assert.deepEqual(await call("offers"),[]);
	t.diagnostic(real ? "Native headless validation" : "Stand-in checker");

	const dir = realpathSync(root);
	writeFileSync(join(dir,"notes.txt"),"before");
	symlinkSync(join(dir,"notes.txt"),join(dir,"pointer"));
	const sample = {root:dir,paths:["notes.txt"],mode:"read"};
	const preview = await manage("preview",{ project:sample });
	const config = { image:image ?? "sha256:"+"a".repeat(64), socket:socket ?? "/unused", project:sample, digest:preview.digest };
	await assert.rejects(manage("preview",{project:{...sample,paths:["pointer"]}}),/regular/);
	await assert.rejects(grant("compute",{...config,limits:{seconds:500}}),/limit/);
	await assert.rejects(grant("compute",{...config,runners:{bad:["local"]}}),/runner/);
	const read = await grant("compute",config);
	writeFileSync(join(dir,"notes.txt"),"changed");
	await assert.rejects(grant("compute",config),/Preview/);
	assert.deepEqual(await call("files",{offer:read}),{mode:"read",revision:0,files:["notes.txt"],total:1});
	await assert.rejects(call("run",{offer:read,language:"bash",request:"x",revision:0,code:"true",save:["notes.txt"]}),/Read-only/);
	await assert.rejects(askPaired(b.computer,"desktop.act",{op:"files",space,offer:read}),/No current/);
	await assert.rejects(askPaired(b.computer,"desktop.manage",{op:"file",offer:read,path:"notes.txt"}),/another device/);
	const repo = join(dir,"project");
	mkdirSync(join(repo,"lib"),{recursive:true});
	writeFileSync(join(repo,"lib","sum.py"),"print(0)\n");
	writeFileSync(join(repo,"lib","run.sh"),'#!/bin/bash\ntest "$(python3 sum.py)" = 42\n',{mode:0o755});
	writeFileSync(join(repo,"other.txt"),"not selected");
	const git = (...args:string[])=>run("git",["-c","user.name=Test","-c","user.email=agent@spaces.local",...args],{cwd:repo});
	await git("init","-q");
	await git("add","lib","other.txt");
	await git("commit","-qm","fixture");
	const commit = (await git("rev-parse","HEAD")).stdout.trim();
	writeFileSync(join(repo,"lib","sum.py"),"unpublished draft");
	const selection = {root:repo,commit,paths:["lib"],mode:"edit"};
	const { manifest,digest } = await manage("preview",{project:selection});
	assert.deepEqual((manifest as Fields[]).map(f=>f.path),["lib/run.sh","lib/sum.py"]);
	assert.equal((manifest as Fields[])[0].executable,true);
	const editable = await grant("compute",{...config,project:selection,digest,input:"sample",label:"Arithmetic",
		runners:{shell:["/bin/bash","-ec"]},limits:{memory:384,cpus:1,seconds:20,runs:12,scratch:80}});
	const info = (await call("offers") as unknown as Fields[]).find(o=>o.offer===editable)!;
	assert.deepEqual(info.tools,["bash","python","shell"]);
	assert.deepEqual(info.project,{mode:"edit",revision:0});
	assert.equal(info.remaining,12);
	assert.equal(info.label,"Arithmetic");
	assert.ok(!JSON.stringify(info).includes(repo));
	const job = (request:string,revision:number,code:string,save?:string[]) =>
		call("run",{offer:editable,request,revision,code,language:"shell",...(save ? {save} : {})});
	await assert.rejects(job("stale",1,"true"),/Stale/);
	await assert.rejects(job("out",0,"true",["../other.txt"]),/relative/);
	assert.deepEqual(await manage("changes",{offer:editable}),{commit,revision:0,changes:[]});

	if (image && socket) await t.test("edit and test a selected project across jobs",async()=>{
		const temp = (request:string,code:string) => call("run",{offer:read,request,revision:0,code,language:"bash"});
		assert.equal((await temp("scratch","echo scratch > notes.txt")).exit,0);
		assert.equal((await temp("read","printf %s \"$(<notes.txt)\"")).stdout,"before");
		const broken = "printf 'print(1)\\n' > lib/sum.py; cd lib; ./run.sh";
		const one = await job("broken",0,broken,["lib/sum.py"]);
		assert.equal(one.exit,1,JSON.stringify(one));
		assert.equal(one.revision,1);
		assert.deepEqual(await job("broken",0,broken,["lib/sum.py"]),one);
		await assert.rejects(job("stale",0,"true"),/Stale/);
		assert.equal((await job("check",1,`test ! -e other.txt && test ! -e .git && test ! -e ../other.txt
read -r word || true; echo "$word"
test "$(</sys/fs/cgroup/memory.max)" = 402653184
python3 lib/sum.py`)).stdout,"sample\n1\n");
		const fixed = await job("fixed",1,"printf 'print(6*7)\\n' > lib/sum.py; cd lib; ./run.sh",["lib/sum.py"]);
		assert.equal(fixed.exit,0);
		assert.equal(fixed.revision,2);
		stop();
		stop = startDesktop();
		assert.equal((await job("verify",2,"cd lib; ./run.sh")).exit,0);
		assert.equal(readFileSync(join(repo,"lib","sum.py"),"utf8"),"unpublished draft");
		const delayed = await job("build",2,"sleep 11; echo done");
		assert.equal(delayed.status,"running");
		let finished = delayed;
		for (let i=0; i<60 && finished.status === "running"; i++) {
			await sleep(250);
			finished = await call("receipt",{offer:editable,request:"build"});
		}
		assert.equal(finished.stdout,"done\n");
		const late = assert.rejects(job("late",2,"sleep 3; echo late > lib/sum.py",["lib/sum.py"]),/Access changed/);
		await sleep(650);
		await manage("revoke",{offer:editable});
		await late;
		await assert.rejects(call("files",{offer:editable}),/No current/);
		assert.deepEqual(await manage("changes",{offer:editable}),{commit,revision:2,changes:[{path:"lib/sum.py",change:"modified"}]});
		const diff = await manage("file",{offer:editable,path:"lib/sum.py"});
		const decode = (file:Json)=>Buffer.from(String((file as Fields).data),"base64").toString();
		assert.equal(decode(diff.before),"print(0)\n");
		assert.equal(decode(diff.after),"print(6*7)\n");
		await assert.rejects(manage("discard",{offer:editable,revision:1}));
		await manage("discard",{offer:editable,revision:2});
		await assert.rejects(manage("changes",{offer:editable}),/unavailable/);
	});

	if (image && socket) await t.test("real Docker jobs",async()=>{
		const offer = await grant("compute",{image,socket,input:"sample"});
		const job = (request:string,code:string,language="python") => call("run",{offer,request,language,code});
		const code = `import os, socket
assert os.getuid()==65534
assert any(line.split()[4] == "/" and "ro" in line.split()[5].split(",") for line in open("/proc/self/mountinfo"))
assert socket.if_nameindex()==[(1,"lo")]
assert not os.path.exists("/var/run/docker.sock")
assert not os.getenv("SPACES_HOME")
assert not os.getenv("HTTP_PROXY")
assert open("/sys/fs/cgroup/memory.max").read().strip() == "268435456"
assert open("/sys/fs/cgroup/pids.max").read().strip() == "64"
open("scratch","w").write("ok")
print(input(), 6*7)`;
		const result = await job("one",code);
		assert.equal(result.stdout,"sample 42\n",JSON.stringify(result));
		assert.deepEqual(await job("one",code),result);
		await assert.rejects(job("one","print(1)"),/already used/);
		assert.equal((await job("two","test ! -f scratch && echo fresh","bash")).stdout,"fresh\n");
		assert.equal((await job("long","import time; time.sleep(20)")).status,"stopped");
		assert.equal((await job("bounded","print('x'*100000)")).stdout,undefined);
		const privateOffer = await grant("compute",{image,socket,model:false});
		assert.deepEqual(await call("run",{offer:privateOffer,request:"private",language:"bash",code:"echo private"}),{status:"withheld"});
		const late = assert.rejects(job("late","import time; time.sleep(3); print('late')"),/Access changed/);
		await sleep(650);
		await manage("revoke",{offer});
		await late;
	});
	await grant("view");
	await invoke("remote.unpair",{id:a.device});
	assert.deepEqual(await manage("list"),[]);
});
