// What Node's permission model (`--permission`) leaves open, closed for a process that runs under it: an updater's
// (`update-run.ts`) and the publish check of an addition (`additions-check.ts`). Called first, before any code it
// fences is imported.
//
// The permission model stops reading files outside `--allow-fs-read`, all writes, child processes and workers. It
// does not stop a connection to a local socket (the brain's own `brain.sock` answers every method), and `node:sqlite`
// opens any file and ATTACHes any other without asking it (Node 24.22). So here a local socket is refused, a database
// opens only where the process may read, and never ATTACHes; with `network: false` every connection is refused.
// `existsSync` answers false for a path the process may not see, as Node says it never throws.
import type * as Fs from "node:fs";
import type * as Net from "node:net";
import type * as Sqlite from "node:sqlite";

/** The code of a refusal of the fence, so the runner can say which export lifts it. */
export const FENCED = "ERR_SPACES_FENCED";

const refuse = (message: string): Error => Object.assign(new Error(message), { code: FENCED });

/** Where a `connect` goes when it is a local socket: its path. */
function socketPath(args: unknown[]): string | undefined {
	const first = Array.isArray(args[0]) ? args[0][0] : args[0];
	if (typeof first === "string" && !/^\d+$/.test(first)) return first;
	if (first !== null && typeof first === "object" && typeof (first as { path?: unknown }).path === "string") return (first as { path: string }).path;
	return undefined;
}

const may = (scope: "fs.read" | "fs.write", path: string) => (process as unknown as { permission: { has: (scope: string, path: string) => boolean } }).permission.has(scope, path);

export function fence({ network }: { network: boolean }): void {
	// The modules' own objects, which `syncBuiltinESMExports` copies into what `import` gives.
	const fs = process.getBuiltinModule("node:fs") as typeof Fs;
	const net = process.getBuiltinModule("node:net") as typeof Net;
	const module = process.getBuiltinModule("node:module") as { registerHooks: unknown; register: unknown; syncBuiltinESMExports: () => void };
	const sqlite = process.getBuiltinModule("node:sqlite") as typeof Sqlite;

	const exists = fs.existsSync;
	fs.existsSync = (path) => {
		try {
			return exists(path);
		} catch {
			return false;
		}
	};

	const connect = net.Socket.prototype.connect;
	net.Socket.prototype.connect = function (this: Net.Socket, ...args: unknown[]) {
		const path = socketPath(args);
		if (path !== undefined) throw refuse(`it connected to the local socket ${path}, which is outside what it may reach`);
		if (!network) throw refuse("it connected to the network, which the publish check does not allow");
		return (connect as (...given: unknown[]) => Net.Socket).apply(this, args);
	} as typeof connect;
	if (!network) globalThis.fetch = () => Promise.reject(refuse("it fetched, which the publish check does not allow"));

	const Database = sqlite.DatabaseSync;
	const deny = sqlite.constants.SQLITE_DENY;
	const ok = sqlite.constants.SQLITE_OK;
	const attach = sqlite.constants.SQLITE_ATTACH;
	class FencedDatabase extends Database {
		constructor(path?: string | Buffer | URL, options?: Sqlite.DatabaseSyncOptions) {
			const file = path === undefined ? undefined : path instanceof URL ? path.pathname : String(path);
			if (file !== undefined && file !== ":memory:" && file !== "") {
				// A database opened to write may also create the file and its journal beside it.
				const scope = options?.readOnly === true ? "fs.read" : "fs.write";
				if (!may("fs.read", file) || !may(scope, file))
					throw Object.assign(new Error(`Access to this API has been restricted: it may not ${scope === "fs.read" ? "read" : "write"} ${file}`), {
						code: "ERR_ACCESS_DENIED",
						permission: scope === "fs.read" ? "FileSystemRead" : "FileSystemWrite",
						resource: file,
					});
			}
			super(path as string, options);
			// ATTACH and VACUUM INTO name files of their own, which nothing above sees.
			super.setAuthorizer((action) => (action === attach ? deny : ok));
		}
		setAuthorizer(): void {
			throw refuse("a database's authorizer is the fence's");
		}
	}
	sqlite.DatabaseSync = FencedDatabase as typeof Database;
	const backup = sqlite.backup;
	sqlite.backup = ((source: Sqlite.DatabaseSync, path: string, options?: Sqlite.BackupOptions) => {
		if (!may("fs.write", String(path))) return Promise.reject(Object.assign(new Error(`it may not write ${path}`), { code: "ERR_ACCESS_DENIED" }));
		return backup(source, path, options);
	}) as typeof backup;

	// A hook registered later runs first and could take the fence's away.
	module.registerHooks = () => {
		throw refuse("module hooks cannot be registered here");
	};
	module.register = () => {
		throw refuse("module hooks cannot be registered here");
	};
	module.syncBuiltinESMExports();
}
