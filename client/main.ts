// Window transport only. No personal store, account discovery, additions or network listener.
// This entry is staged beside the common protocol by scripts/components.sh.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recipes } from "../brain/src/connections/recipes.ts";
import { Session } from "../brain/src/connections/session.ts";
import { unpack, pack } from "../brain/src/connections/wire.ts";
import { handle, listen, serve, settled, type Json } from "../brain/src/rpc.ts";
import { current, follow, publish, seed } from "../brain/src/topics.ts";
import { HOME, SOCKET } from "../brain/src/home.ts";
import { look, looked } from "../brain/src/look.ts";
const navigation = existsSync(join(import.meta.dirname, "navigation.ts")) ? await import("./navigation.ts") : undefined;
const file = join(HOME, "connections.json");
class Reader extends Session {
  protected presentation(link: import("../brain/src/connections/session.ts").Connection) {
    return navigation?.decorate(link) ?? {};
  }
  save() {
    writeFileSync(file + ".new", JSON.stringify(this.state), { mode: 0o600 });
    renameSync(file + ".new", file);
    this.emit();
  }
}
const state = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { links: [] };
for (const link of state.links) unpack(pack(link));
seed("connections", []);
seed("settings", { models: [] });
const reader = new Reader(
  state,
  async () => {
    throw Error("No personal model on this client");
  },
  (v) => publish("connections", v as Json),
);
reader.recipes = recipes(join(import.meta.dirname, "../ui"));
handle("ready", () => ({ live: join(import.meta.dirname, "../ui"), app: current("app").rev }));
handle("watch", (p) => follow(String(p.topic), Number(p.rev) || 0, typeof p.epoch === "string" ? p.epoch : undefined));
handle("connections.view", async p => await reader.view(p, "client") as Json);
handle("connections", async (p) => (await (navigation ? navigation.navigate(reader, p) : reader.act(p))) as Json);
for (const name of ["host.active", "host.loaded", "host.notifier", "brain.shown", "remote.me"]) handle(name, () => null);
handle("host.window", (p) => {
  publish("window", p);
  return null;
});
let close = () => {};
if (process.env.SPACES_DEV_INPUT === "1") {
  let n = 0;
  handle("dev.input", (p) => {
    publish("dev/input", { ...p, n: ++n });
    return null;
  });
  handle("app.look", async () => ({ jpeg: (await look()).pages[0] }));
  handle("host.looked", (p) => {
    looked(Number(p.n), p as { path?: string });
    return null;
  });
  close = listen(SOCKET);
}
settled();
await reader.start();
await serve();
reader.stop();
close();
process.exit(0);
