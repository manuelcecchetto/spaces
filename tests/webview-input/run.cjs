// Run on a Windows desktop from the Spaces repo root, after building.
const {spawn,spawnSync} = require('node:child_process');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
const exe = path.resolve(process.argv[2] || 'target/release/spaces.exe');
const home = fs.mkdtempSync(path.resolve('target/webview-test-'));
const env = {...process.env, PATH: 'C:/Windows/System32;'+process.env.PATH,
  SPACES_HOST_EXE: exe, SPACES_HOME: home, SPACES_DEV_APP: path.join(__dirname,'hover-probe'),
  SPACES_DEV_INPUT:'1', SPACES_REMOTE_PORT:'47947'};
const events = [];
const server = http.createServer((req,res) => {
  if (/^\/(page|mode|behind)\d$/.test(req.url)) events.push(req.url.slice(1));
  res.end(`<html><body style="margin:0;height:100vh" onclick="window.ipc.postMessage('ok')">Embedded page</body></html>`);
});
async function test(){
  const fd = fs.openSync(path.join(home,'test.log'),'w');
  const child = spawn(exe,[],{env,stdio:['ignore',fd,fd]});
  fs.closeSync(fd);
  try {
    await pause(7000);
    for (const y of [180,45,180,45,180,45,180]) {
      if (child.exitCode !== null) throw Error(`Spaces exited; see ${home}`);
      const answer = spawnSync(process.execPath,['brain/bin/call.ts','dev.input',JSON.stringify({type:'click',x:140,y})],{env,encoding:'utf8',timeout:3500});
      if (answer.status !== 0) throw Error(answer.stderr || 'Input failed');
      await pause(650);
    }
    console.log(events.join(' '));
    require('node:assert/strict').deepEqual(events,['page0','mode1','behind1','mode2','page2','mode3','behind3']);
    console.log('PASS: visible, omitted, restored, zero-sized');
  } finally { child.kill(); }
}
server.listen(47946,'127.0.0.1',()=>test().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>server.close()));
