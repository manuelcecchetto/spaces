// Node's cache of compiled code, for the brain's own modules and pi's: without it each start compiles them all again
// (measured 2026-12-11, docs/notes/brain.md). The window names the folder in NODE_COMPILE_CACHE (`src/brain.rs`), so the
// modules `main.ts` imports are kept as well; this, imported first, takes it out of the environment so the commands the
// brain and the agent run do not inherit it, and says whether the cache is on, for `main.ts` to write it out once the
// brain has loaded. A brain started another way (a test, `bin/`) runs without it.
import { getCompileCacheDir } from "node:module";

delete process.env.NODE_COMPILE_CACHE;

/** Whether compiled code is being kept (`flushCompileCache` writes what was compiled so far). */
export const compiled = getCompileCacheDir() !== undefined;
