// App Store Connect API from the command line: node scripts/asc.mjs <METHOD> <path> [json body]
// The key is ~/.spaces-signing/asc.json ({ keyId, issuerId, keyFile }) beside its .p8; nothing of it is printed.
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const dir = process.env.SPACES_ASC_DIR ?? join(homedir(), ".spaces-signing");
const config = JSON.parse(readFileSync(join(dir, "asc.json"), "utf8"));
const key = readFileSync(join(dir, config.keyFile), "utf8");
const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: "ES256", kid: config.keyId, typ: "JWT" });
const body = b64({ iss: config.issuerId, iat: now, exp: now + 1000, aud: "appstoreconnect-v1" });
const signature = createSign("SHA256").update(`${head}.${body}`).sign({ key, dsaEncoding: "ieee-p1363" }).toString("base64url");
const [method = "GET", path = "/v1/apps", data] = process.argv.slice(2);
const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
  method,
  headers: { authorization: `Bearer ${head}.${body}.${signature}`, "content-type": "application/json" },
  body: data,
});
const text = await response.text();
process.stdout.write(text ? text : `${response.status}\n`);
if (!response.ok) { console.error(`\n${method} ${path}: ${response.status}`); process.exit(1); }
