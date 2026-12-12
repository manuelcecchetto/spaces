// A separate synthetic source, not a workflow or part of either app. It owns its data and policy.
// A revisioned counter and its duplicate suppression are committed together even if no reply is sent.
import { createServer } from 'node:tls';
import { randomBytes, createHash } from 'node:crypto';
import { writeFileSync, readFileSync, renameSync, existsSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function toolFixture(home, name) {
  const path = join(home, name + '.sock'), config = join(home, name + '.json'), state = join(home, name + '.state');
  if (!existsSync(config)) writeFileSync(config, JSON.stringify({ path, verify: true, key: randomBytes(32).toString('hex') }), { mode: 0o600 });
  const { key } = JSON.parse(readFileSync(config, 'utf8'));
  if (!existsSync(state)) writeFileSync(state, JSON.stringify({ count: 0, receipts: [] }));
  const read = () => JSON.parse(readFileSync(state, 'utf8'));
  const policy = {
    resource: 'paper', queue: null, verifiable: new Set(), probes: /** @type {{nonce: string}[]} */ ([]), stale: false, beforeVerify: async () => {},
    config, read, allowed: new Set(), calls: [], inquiries: [], ready: [], deny: false, lose: false, mismatch: false, oversized: false,
    beforeReady: async () => {}, beforeReply: async () => {},
    close: async () => { server.close(); await once(server, 'close'); },
  };
  const server = createServer({
    minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: 'DHE-PSK-AES256-GCM-SHA384', dhparam: 'auto',
    pskCallback: (_, id) => id === 'spaces-tool-v1' ? Buffer.from(key, 'hex') : null,
  }, async peer => {
    peer.setTimeout(5000, () => peer.destroy());
    peer.setEncoding('utf8');
    let raw = '', authorization;
    try {
      for await (const part of peer) {
        raw += part;
        if (raw.length > 64000) break;
        if (!raw.includes('\n')) continue;
        const frame = JSON.parse(raw);
        const { version, phase, digest, route, input, nonce } = frame;
        raw = '';
        if (version !== 1) break;
        if (phase === 'verify') {
          if (authorization || typeof nonce !== 'string' || typeof digest !== 'string' ||
              Object.keys(frame).length !== 4) break;
          policy.probes.push(frame);
          await policy.beforeVerify();
          const effect = read().effects?.[digest];
          if (policy.deny || !effect || effect.until <= Date.now() ||
              !policy.verifiable.has(effect.room + ':' + effect.actor)) break;
          peer.end(JSON.stringify({ version, digest: policy.mismatch ? 'other' : digest, nonce: policy.stale ? 'old' : nonce,
            status: 'verified', ...(policy.oversized ? { output: 'private' } : {}) }) + '\n');
          return;
        }
        if (digest !== hash(route)) break;
        if (phase === 'authorize') {
          if (input !== undefined || authorization) break;
          policy.inquiries.push(route);
          await policy.beforeReady();
        }
        // Independent source checks. The host cannot grant another resource or bypass the compare-and-set.
        const data = read();
        if (policy.deny || !policy.allowed.has(route.room + ':' + route.actor) ||
            route.until <= Date.now() || data.receipts.includes(digest)) break;
        if (policy.queue) {
          // Confirm queue admission only. A trusted local setup decides whether and when to run.
          if (route.tool !== 'enqueue' || route.resource !== 'stock' || route.verb !== 'submit' ||
              policy.queue.get(digest) !== route.revision) break;
        } else if (route.tool !== 'counter' || route.resource !== policy.resource || route.revision !== 'v' + data.count ||
            !['read', 'increment'].includes(route.verb)) break;
        if (phase === 'authorize') {
          authorization = digest;
          peer.write(JSON.stringify({ version, digest, status: 'ready' }) + '\n', error => {
            if (!error) policy.ready.push(digest);
          });
          continue;
        }
        if (phase !== 'execute' || authorization !== digest || hash(input) !== route.inputHash) break;
        if (policy.queue) {
          if (input !== 'two-counts') break;
        } else if (route.verb === 'increment') {
          if (input !== ' +1 ') break;
          data.count++;
        } else if (input !== '') break;
        policy.calls.push({ route, input });
        data.receipts.push(digest);
        (data.effects ??= {})[digest] = { room: route.room, actor: route.actor, until: route.until };
        writeFileSync(state + '.partial', JSON.stringify(data));
        renameSync(state + '.partial', state);
        await policy.beforeReply();
        if (!policy.lose) peer.end(JSON.stringify({ version, digest: policy.mismatch ? 'other' : digest,
          status: 'complete', output: policy.oversized ? "X".repeat(8001) : name + ':' + data.count }) + '\n');
        else peer.destroy();
        return;
      }
    } catch { /* the caller may drop its connection */ }
    peer.destroy();
  });
  server.listen(path);
  await once(server, 'listening');
  return policy;
}
