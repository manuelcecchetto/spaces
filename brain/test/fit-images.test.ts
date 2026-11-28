// Images of tool results fit the model's limits (`fit-images.ts`, pi-durable's `fit-images` extension with a Photon
// processor loaded at the first image). Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";

import { fitImages as fit } from "@earendil-works/pi-durable/images/fit";
import { DEFAULT_IMAGE_LIMITS } from "@earendil-works/pi-durable/tools";
import { fitImages, lazyProcessor } from "../src/fit-images.ts";

/** A grey PNG of `width` by `height`, made here so the test needs no file. */
function png(width: number, height: number): Buffer {
	const crcTable = Array.from({ length: 256 }, (_, n) => {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		return c >>> 0;
	});
	const crc = (data: Buffer) => {
		let c = 0xffffffff;
		for (const byte of data) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
		return (c ^ 0xffffffff) >>> 0;
	};
	const chunk = (kind: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(kind, "ascii"), data]);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(crc(body), body.length + 4);
		return out;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8; // bit depth
	header[9] = 0; // greyscale
	const rows = Buffer.alloc((width + 1) * height, 0x80);
	for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

test("an image larger than the model takes is shrunk with a note; one within its limits passes as it is", { timeout: 30_000 }, async () => {
	const processor = lazyProcessor();
	const big = { type: "image" as const, data: png(4000, 100).toString("base64"), mimeType: "image/png" };
	const fitted = await fit([{ type: "text", text: "shot" }, big], DEFAULT_IMAGE_LIMITS, processor);
	assert.equal(fitted.kind, "fitted");
	assert.ok(fitted.kind === "fitted");
	assert.equal(fitted.content[0]?.type, "text");
	const image = fitted.content[1];
	assert.ok(image?.type === "image" && image.data !== big.data);
	assert.match(fitted.notes.join(" "), /4000x100/);
	const small = { type: "image" as const, data: png(40, 30).toString("base64"), mimeType: "image/png" };
	assert.deepEqual(await fit([small], DEFAULT_IMAGE_LIMITS, processor), { kind: "unchanged" });
});

test("Photon is loaded at the first image, once, and again after a load that failed", async () => {
	let loads = 0;
	let fail = true;
	const processor = lazyProcessor(async () => {
		loads += 1;
		if (fail) throw new Error("no wasm");
		return { prepare: async () => ({ data: "AA==", mimeType: "image/png" }) };
	});
	assert.equal(loads, 0, "nothing is loaded before an image");
	await assert.rejects(processor.prepare(new Uint8Array(1), "image/png", DEFAULT_IMAGE_LIMITS), /no wasm/);
	fail = false;
	await processor.prepare(new Uint8Array(1), "image/png", DEFAULT_IMAGE_LIMITS);
	await processor.prepare(new Uint8Array(1), "image/png", DEFAULT_IMAGE_LIMITS);
	assert.equal(loads, 2);
});

test("the extension is pi-durable's afterTool hook on tool tasks", () => {
	const extension = fitImages(lazyProcessor(async () => assert.fail("not loaded")));
	assert.equal(extension.name, "fit-images");
	assert.equal(extension.hooks?.length, 1);
});
