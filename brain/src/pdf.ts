// A space as a PDF: the pictures the stage draws of it (`drawForPrint` in look.ts), one page each, written into a
// PDF file by hand. A PDF of JPEG pages needs no library: each picture is an image the page draws over its whole
// area, kept as the JPEG it is (DCTDecode). The pages are as many points wide as the space was drawn, so the PDF
// shows it at the size it has on screen, sharp at the display's resolution. Its text is in the pictures: it reads and
// prints, and it cannot be selected.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { drawForPrint } from "./look.ts";

/** A JPEG's size in pixels, from its frame header. */
function jpegSize(data: Buffer): { width: number; height: number } {
	let at = 2;
	while (at + 9 < data.length) {
		if (data[at] !== 0xff) throw new Error("not a JPEG");
		const marker = data[at + 1];
		const length = data.readUInt16BE(at + 2);
		// The frame headers: baseline, extended, progressive and the rest, less DHT, JPG and DAC.
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
			return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
		at += 2 + length;
	}
	throw new Error("the JPEG has no size");
}

/** A PDF of JPEG pages, each `width` points wide and as tall as its picture is at that width. */
export function pdfOf(pictures: readonly Buffer[], width: number, title: string): Buffer {
	const objects: Buffer[] = [];
	/** Adds an object and returns its number. */
	const add = (body: Buffer | string) => objects.push(typeof body === "string" ? Buffer.from(body, "latin1") : body);
	// 1 the catalog, 2 the page tree, 3 the information; the pages follow, three objects each.
	add("<< /Type /Catalog /Pages 2 0 R >>");
	add("");
	const text = (value: string) => `(${value.replace(/[\\()]/g, "\\$&").replace(/[^\x20-\x7e]/g, "")})`;
	add(`<< /Title ${text(title)} /Producer (Spaces) >>`);
	const kids: number[] = [];
	for (const picture of pictures) {
		const size = jpegSize(picture);
		const height = Math.round(((size.height * width) / size.width) * 100) / 100;
		const image = add(
			Buffer.concat([
				Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${size.width} /Height ${size.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${picture.length} >>\nstream\n`, "latin1"),
				picture,
				Buffer.from("\nendstream", "latin1"),
			]),
		);
		const draw = `q ${width} 0 0 ${height} 0 0 cm /P Do Q`;
		const content = add(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
		kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /P ${image} 0 R >> >> /Contents ${content} 0 R >>`));
	}
	objects[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((kid) => `${kid} 0 R`).join(" ")}] /Count ${kids.length} >>`, "latin1");
	const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
	let length = parts[0].length;
	const offsets: number[] = [];
	objects.forEach((body, index) => {
		offsets.push(length);
		const object = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")]);
		parts.push(object);
		length += object.length;
	});
	const table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
	parts.push(Buffer.from(`${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${length}\n%%EOF\n`, "latin1"));
	return Buffer.concat(parts);
}

/** A file in Downloads named after `title` that is not there yet: "Diet.pdf", then "Diet 2.pdf". */
function freeName(title: string, folder: string): string {
	const stem = title.replace(/[/:\\]/g, "-").replace(/\s+/g, " ").trim().slice(0, 120) || "Space";
	for (let n = 1; ; n++) {
		const path = join(folder, n === 1 ? `${stem}.pdf` : `${stem} ${n}.pdf`);
		if (!existsSync(path)) return path;
	}
}

/**
 * Draws a space, or a page of it, and writes it as a PDF in Downloads, or in `folder` for a window on another device,
 * which keeps it in its own Downloads. Resolves with the file and its pages.
 */
export async function exportPdf(
	space: string,
	title: string,
	page?: { page: string; id?: string },
	folder = join(homedir(), "Downloads"),
): Promise<{ path: string; pages: number; cut: boolean }> {
	const { files, width, cut } = await drawForPrint(space, page);
	try {
		const pdf = pdfOf(
			files.map((file) => readFileSync(file)),
			width,
			title,
		);
		const path = freeName(title, folder);
		writeFileSync(path, pdf);
		return { path, pages: files.length, cut };
	} finally {
		for (const file of files) rmSync(file, { force: true });
	}
}
