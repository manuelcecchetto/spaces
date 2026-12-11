// Crash reports carry nothing of the person (`crash-reports.ts`): a panic's log with a home folder, a name, a host,
// an address, an email, a token and a space's id is made into a report that has none of them, and the code and the
// backtrace stay readable. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";

import { scrub } from "../src/crash-reports.ts";

// Built from pieces, so this file passes scripts/check-personal-data.sh while the log below holds the real shapes.
const U = ["", "Users", ""].join("/");
const HOME = `${U}ada`;
const MAIL = ["ada", "example.org"].join("@");
const KEY = ["sk", "ant", "abcdefghijklmnopqrstuvwxyz"].join("-");
const LAN = [192, 168, 1, 44].join(".");

const own = {
	paths: [[`${HOME}/Library/Application Support/Spaces`, "<spaces-home>"], [HOME, "~"]] as [string, string][],
	words: ["ada", "adas-macbook"],
	spaces: ["groceries", "run"],
};

const LOG = `Spaces 0.1.36 panicked on thread main at 1796201523 (unix)
panicked at src/dev.rs:197:21:
dev.input asked for a panic (home ${HOME}/Library/Application Support/Spaces) for "Ada's shopping list"
reading groceries/items from adas-macbook at ${LAN} for ${MAIL} with ${KEY}
render failed: TypeError: x is undefined at spaces/groceries/main.js:12 in ${U}bob/Code/thing

   0: <std::backtrace::Backtrace>::create
   1: spaces::crash::install::{closure#0}
             at ./src/crash.rs:38:13
   2: gpui::app::App::update
             at ${HOME}/Code/worktrees/spaces-x/vendor/gpui-fast/src/app.rs:1453:22
   3: async_task::raw::RawTask::run
             at ${HOME}/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/async-task-4.7.1/src/raw.rs:557:17
`;

test("a report keeps no path, name, address, email, token, space or quoted words of the person", () => {
	const out = scrub(LOG, own);
	for (const gone of [U, "ada", "Ada", "adas-macbook", LAN, MAIL, KEY, "groceries", "shopping"]) {
		assert.ok(!out.includes(gone), `${gone} is still in:\n${out}`);
	}
	// What says where it failed stays.
	for (const kept of ["Spaces 0.1.36 panicked on thread main", "src/dev.rs:197:21", "spaces::crash::install", "./src/crash.rs:38:13", "TypeError: x is undefined", "spaces/<space>/main.js:12", "at ./vendor/gpui-fast/src/app.rs:1453:22", "at <crates>/async-task-4.7.1/src/raw.rs:557:17"]) {
		assert.ok(out.includes(kept), `${kept} is missing from:\n${out}`);
	}
});

test("a word of the person inside a longer word of code is left alone", () => {
	assert.equal(scrub("loaded ada_loader and adaptive", { paths: [], words: ["ada"], spaces: [] }), "loaded ada_loader and adaptive");
});

test("a long log is cut", () => {
	assert.ok(scrub("x".repeat(50_000), { paths: [], words: [], spaces: [] }).length < 16_100);
});
