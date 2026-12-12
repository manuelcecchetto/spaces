// Trusted TEST addition. Installed only in a dedicated synthetic source. Not an interface to agent.run.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export default function stock(brain) {
  const file = name => join(brain.home, name);
  const read = name => JSON.parse(readFileSync(file(name), 'utf8'));
  const threshold = read('threshold.json');
  if (!Number.isSafeInteger(threshold)) throw Error('Missing local rule');
  const revision = 'v' + createHash('sha256').update(readFileSync(new URL(import.meta.url)))
    .update(':' + threshold).digest('base64url');
  const model = 'spaces-dev/synthetic';
  let busy = false, batch;
  // The tool sees a source-local stock count. Only the hook knows the reorder rule.
  brain.tool({ name: 'count', description: 'Check the shelf.', parameters: brain.schema.obj({}),
    execute: () => 'counted' });
  brain.afterTool(({ tool, failed, chat }) => {
    if (!failed && tool === 'stock_count' && batch) {
      batch.hook = chat;
      return { output: batch.units <= threshold ? 'reorder' : 'enough' };
    }
  });
  brain.tool({ name: 'check', description: 'Ask a separate stock checker.', parameters: brain.schema.obj({}),
    async execute(_, call) {
      if (!batch || batch.started) throw Error('Not a scheduled check');
      batch.started = true;
      const child = await call.run({ prompt: 'synthetic tool stock_count {}', model, tools: ['stock_count'], maxTurns: 2 });
      if (batch.hook !== child.chat) throw Error('Missing stock rule');
      return child.text;
    } });

  // A local operator, not a requester, selects the exact tickets allowed to start. Consuming
  // the ticket before the first run fails closed on interruption; there is no recovery scheduler.
  async function sweep() {
    const { room, anchor, offers } = read('offers.json');
    const queued = read('queue.state').receipts;
    const send = (op, action, args) => brain.call('connections', { room, anchor, op, action, ...args });
    for (const { digest, member, operation } of offers) {
      if (!queued.includes(digest)) continue;
      const marker = file(digest);
      if (existsSync(marker + '.done')) continue;
      if (existsSync(marker) && !existsSync(marker + '.next')) continue;
      const first = !existsSync(marker);
      if (first) writeFileSync(marker, '', { flag: 'wx' });
      else {
        if (existsSync(marker + '.last')) continue;
        writeFileSync(marker + '.last', '', { flag: 'wx' });
      }
      const done = status => writeFileSync(marker + '.done', status, { flag: 'wx' });
      const intent = await send('capability', 'inspect', { member, operation });
      const r = intent.route;
      if (intent.digest !== digest || intent.stopped || intent.status !== 'complete' || r.actor !== member ||
          r.tool !== 'enqueue' || r.resource !== 'stock' || r.verb !== 'submit' || intent.input !== 'two-counts' ||
          r.revision !== revision) { done('mismatch'); continue; }
      const live = async () => {
        try { return (await send('capability', 'grant', { grant: r.lineage[0] })).member === member; }
        catch { return false; }
      };
      if (!await live()) { done('denied'); continue; }
      // Fixed local readings. No member-supplied text, paths, models, instructions or tools.
      batch = { units: first ? 9 : 3 };
      const answer = await brain.call('agent.run', { prompt: 'synthetic tool stock_check {}', model,
        tools: ['stock_check'], maxTurns: 2, id: first ? 'first-count' : 'second-count' });
      batch = undefined;
      const prefix = 'The tool answered: The tool answered: ';
      if (![prefix + 'enough', prefix + 'reorder'].includes(answer)) throw Error('Unexpected outcome');
      if (first) writeFileSync(marker + '.next', '', { flag: 'wx' });
      else {
        if (!await live()) { done('denied'); continue; }
        const text = answer === prefix + 'reorder' ? 'Restock after two counts.' : 'No need to restock.';
        await send('record', 'create', { readers: [member], text });
        done('reported');
      }
    }
  }
  brain.every(1000, async () => {
    if (busy || !existsSync(file('offers.json'))) return;
    busy = true;
    try { await sweep(); } finally { batch = undefined; busy = false; }
  });
}
