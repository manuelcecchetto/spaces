// The QR code Settings › Phone shows (`qr.ts`). Whether a reader decodes it is checked against Apple's Vision
// framework by hand (every version, damaged copies, and mutants of the encoder); this pins its structure.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";

const { qr } = await import("../src/qr.ts");

const at = (rows: string[], x: number, y: number) => rows[y][x] === "1";

/** The 15 format bits read around the top left finder, unmasked: level and mask. */
function format(rows: string[]): { level: number; mask: number; bits: number } {
	const read: boolean[] = [];
	for (let i = 0; i <= 5; i++) read.push(at(rows, 8, i));
	read.push(at(rows, 8, 7), at(rows, 8, 8), at(rows, 7, 8));
	for (let i = 9; i < 15; i++) read.push(at(rows, 14 - i, 8));
	const bits = read.reduce((value, bit, i) => value | (Number(bit) << i), 0) ^ 0x5412;
	return { level: bits >>> 13, mask: (bits >>> 10) & 7, bits };
}

test("the smallest version the text fits, at medium error correction", () => {
	// Version 1-M holds 14 bytes, 2-M 26, 9-M 180, 10-M 213 (whose length field is 16 bits).
	for (const [length, size] of [[1, 21], [14, 21], [15, 25], [26, 25], [27, 29], [180, 53], [181, 57], [213, 57], [214, 61]]) {
		assert.equal(qr("x".repeat(length)).length, size, `${length} bytes`);
	}
	assert.throws(() => qr("x".repeat(2332)));
});

test("finders, timing lines, the dark module and the format information are in place", () => {
	for (const text of ["a", "spaces://pair#p=47823&i=x&k=y&h=Mac.local", "é".repeat(90)]) {
		const rows = qr(text);
		const size = rows.length;
		for (const [x0, y0] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
			for (let y = 0; y < 7; y++)
				for (let x = 0; x < 7; x++) {
					const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
					assert.equal(at(rows, x0 + x, y0 + y), ring !== 2, `finder at ${x0},${y0}`);
				}
		}
		for (let i = 8; i < size - 8; i++) {
			assert.equal(at(rows, i, 6), i % 2 === 0);
			assert.equal(at(rows, 6, i), i % 2 === 0);
		}
		assert.equal(at(rows, 8, size - 8), true, "the dark module");
		const { level, bits } = format(rows);
		assert.equal(level, 0, "level M");
		// A valid BCH(15,5) codeword: its remainder by the generator is zero.
		let rem = bits;
		for (let i = 14; i >= 10; i--) if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
		assert.equal(rem, 0);
	}
});

test("a version of 7 or more carries its number", () => {
	const rows = qr("x".repeat(150));
	const size = rows.length;
	const version = (size - 17) / 4;
	assert.ok(version >= 7);
	let bits = 0;
	for (let i = 0; i < 18; i++) bits |= Number(at(rows, Math.floor(i / 3), size - 11 + (i % 3))) << i;
	assert.equal(bits >>> 12, version);
});

test("the same text gives the same code", () => {
	assert.deepEqual(qr("spaces"), qr("spaces"));
	assert.notDeepEqual(qr("spaces"), qr("Spaces"));
});
