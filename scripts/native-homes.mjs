// Run from the repository root with Node 24 and a fresh cargo build.
// Two isolated native windows. The look stage plays real controls, not remote code.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect } from "node:net";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

mkdirSync("target",{recursive:true});
const root = mkdtempSync("target/views-");
const brains = new Map();
function rpc(home, method, params) {
	return new Promise((ok, fail) => {
		const socket = connect(join(root, home, "brain.sock"));
		let line = "";
		socket.setEncoding("utf8");
		socket.setTimeout(15000, () => socket.destroy(Error("No reply")));
		socket.on("error", fail);
		socket.on("close", () => fail(Error("Connection closed")));
		socket.on("data", (part) => {
			line += part;
			if (!line.includes("\n")) return;
			socket.end();
			const answer = JSON.parse(line);
			if (answer.error) fail(Error(answer.error));
			else ok(answer.result);
		});
		socket.write(JSON.stringify({ id: 1, method, params }) + "\n");
	});
}
console.log(root);
// macOS limits Unix socket paths to 103 bytes. Bind the very same socket
// relative to the test process on long worktree paths; keep HOME absolute for git.
const env = {};
if (process.platform === "darwin" && Buffer.byteLength(join(process.cwd(),root,"a","brain.sock")) > 103) {
  const script = join(process.cwd(), root, "short-socket.cjs");
  writeFileSync(script, `
    const net = require("node:net"), path = require("node:path");
    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function(socket, ...args) {
      if (socket === path.join(process.env.SPACES_HOME, "brain.sock"))
        socket = path.relative(process.cwd(), socket);
      return listen.call(this, socket, ...args);
    };
  `);
  env.NODE_OPTIONS = '--require="' + script + '"';
}
async function start(home, extra = {}, probe = null) {
  const dir = join(process.cwd(),root,home);
  mkdirSync(join(dir,"pi"),{recursive:true});
  writeFileSync(join(dir,"config.json"),JSON.stringify({onboarded:true,model:"spaces-dev/synthetic"}));
  const child = spawn("target/debug/spaces",[],{env:{
    PATH:process.env.PATH, HOME:dir, SPACES_HOME:dir, PI_CODING_AGENT_DIR:join(dir,"pi"),
    SPACES_DEV_MODEL:"1", PI_CLAUDE_CODE_COMMAND:join(dir,"no-provider"),
    SPACES_DEV_APP:"seed", ...env, ...extra,
    ...(probe ? {NODE_OPTIONS:(env.NODE_OPTIONS ?? "") + ' --import="' + probe + '"'} : {})
  },stdio:["ignore","ignore","inherit"]});
  brains.set(home,child);
  const end = Date.now()+20000;
  while (Date.now()<end && child.exitCode===null && !child.signalCode) {
    try { await rpc(home,"watch",{topic:"connections",rev:0}); return; }
    catch(e){ if (!["ENOENT","ECONNREFUSED"].includes(e.code)) throw e; }
    await delay(150);
  }
  throw Error("Home failed to start");
}
async function stop() {
  for (const [home,child] of [...brains].reverse()) {
    if (child.exitCode===null && !child.signalCode) {
      const dead = once(child,"exit");
      child.kill();
      const timer = setTimeout(()=>child.kill("SIGKILL"),5000);
      await dead;
      clearTimeout(timer);
    }
    brains.delete(home);
  }
}
export { root, start, stop, rpc };
