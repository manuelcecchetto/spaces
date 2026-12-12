// Public and permanent by design. Never touch the encrypted room namespace, or accept a room as a publication.
import { DurableObject } from "cloudflare:workers";
import { packetLimit, pageSize, readText, route, verifyCard, verifySource, versionId } from "../../../seed/brain/explore/wire.mjs";

const answer = (value, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });

export class Catalogue extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS bundles (hash TEXT PRIMARY KEY, source TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS releases (
      seq INTEGER PRIMARY KEY, author TEXT NOT NULL, space TEXT NOT NULL, version TEXT NOT NULL, card TEXT NOT NULL,
      UNIQUE(author,space,version))`);
  }

  async fetch(request) {
    const url = new URL(request.url);
    const hash = url.pathname.slice(route.length + 1);
    if (request.method === "GET" && versionId(hash)) {
      const row = this.sql.exec("SELECT source FROM bundles WHERE hash = ?", hash).toArray()[0];
      if (!row) return answer(null, 404);
      return new Response(row.source, { headers: { "content-type": "application/json", "x-content-type-options": "nosniff", "cache-control": "public,max-age=31536000,immutable" } });
    }
    if (url.pathname !== route) return answer(null, 404);
    if (request.method === "GET") {
      const before = Number(url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER);
      if (!Number.isSafeInteger(before) || before < 1) return answer(null, 400);
      // A mirror can enumerate *all* versions; the app asks only for the latest by each key and name.
      const heads = url.searchParams.get("versions") === "all" ? "" : "AND seq IN (SELECT MAX(seq) FROM releases GROUP BY author,space)";
      const rows = this.sql.exec(`SELECT seq,card FROM releases WHERE seq < ? ${heads} ORDER BY seq DESC LIMIT ?`, before, pageSize + 1).toArray();
      return answer({ cards: rows.slice(0, pageSize).map((row) => JSON.parse(row.card)), before: rows.length > pageSize ? rows[pageSize - 1].seq : null });
    }
    if (request.method !== "POST") return answer(null, 405);
    let card, source;
    try {
      const packet = JSON.parse(await readText(request, packetLimit));
      card = await verifyCard(packet.card);
      source = packet.source;
      await verifySource(card.version, source);
    } catch { return answer(null, 400); }
    // Replaying a signed release cannot move it to the front, even after newer versions.
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("INSERT OR IGNORE INTO bundles VALUES (?, ?)", card.version, source);
      this.sql.exec("INSERT OR IGNORE INTO releases(author,space,version,card) VALUES (?, ?, ?, ?)", card.author, card.space, card.version, JSON.stringify(card));
    });
    return answer({ version: card.version });
  }
}
