// What the person hands to the app: photos and other files, picked in a dialog or dropped on the window.
//
// Each is copied into `<home>/uploads` at once, so it stays where the agent and the spaces can reach it whatever
// happens to the original. A view shows one with `image("uploads/<file>")`; the agent gets its path, and a picture
// is also put before the model itself.
//
// The dialog is the window's (src/files.rs): the brain asks through the `host/pick` topic and is answered with
// `host.picked`. What is dropped on the window arrives as `host.dropped`.
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, extname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { HOME } from "./home.ts";
import { onlyHere } from "./device.ts";
import { LINUX, WINDOWS } from "./system.ts";
import { publish } from "./topics.ts";

const run = promisify(execFile);

/**
 * Pictures made smaller, cut or turned into JPEG: by `sips` on a Mac, by .NET's System.Drawing through PowerShell on
 * Windows, which every Windows has, by ImageMagick on Linux. `side`: the longest side at most; `square`: the middle square, that many across.
 */
async function picture(from: string, to: string, change: { side?: number; square?: number }): Promise<void> {
	if (LINUX) {
		// ImageMagick, which most Linux desktops ship (Bazzite, Fedora, Ubuntu); `magick` is 7, `convert` the older one.
		const first = `${from}[0]`;
		const shape = change.square !== undefined
			? ["-resize", `${change.square}x${change.square}^`, "-gravity", "center", "-extent", `${change.square}x${change.square}`]
			: change.side === undefined ? [] : ["-resize", `${change.side}x${change.side}>`];
		const args = [first, "-auto-orient", "-background", "white", "-flatten", ...shape, "-quality", "88", `jpeg:${to}`];
		await run("magick", args, { timeout: 30_000 }).catch(() => run("convert", args, { timeout: 30_000 }));
		return;
	}
	if (!WINDOWS) {
		if (change.square !== undefined) {
			const { stdout } = await run("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", from], { timeout: 15_000 });
			const width = Number(/pixelWidth: (\d+)/.exec(stdout)?.[1]);
			const height = Number(/pixelHeight: (\d+)/.exec(stdout)?.[1]);
			if (!(width > 0 && height > 0)) throw new Error("no size");
			// The shorter side becomes the tile's side, then the middle is cut out of the longer one.
			const resample = width < height ? "--resampleWidth" : "--resampleHeight";
			await run("/usr/bin/sips", ["-s", "format", "jpeg", resample, String(change.square), from, "--out", to], { timeout: 30_000 });
			await run("/usr/bin/sips", ["-c", String(change.square), String(change.square), to], { timeout: 30_000 });
			return;
		}
		const side = change.side === undefined ? [] : ["-Z", String(change.side)];
		await run("/usr/bin/sips", ["-s", "format", "jpeg", ...side, from, "--out", to], { timeout: 30_000 });
		return;
	}
	const script = `
Add-Type -AssemblyName System.Drawing
$from = $env:SPACES_FROM; $to = $env:SPACES_TO; $side = [int]$env:SPACES_SIDE; $square = [int]$env:SPACES_SQUARE
$image = [System.Drawing.Image]::FromFile($from)
try {
  $w = $image.Width; $h = $image.Height
  if ($square -gt 0) { $cut = [Math]::Min($w, $h); $sx = [int](($w - $cut) / 2); $sy = [int](($h - $cut) / 2); $sw = $cut; $sh = $cut; $tw = $square; $th = $square }
  else { $sx = 0; $sy = 0; $sw = $w; $sh = $h; $scale = 1.0; if ($side -gt 0 -and [Math]::Max($w, $h) -gt $side) { $scale = $side / [Math]::Max($w, $h) }; $tw = [Math]::Max(1, [int]($w * $scale)); $th = [Math]::Max(1, [int]($h * $scale)) }
  $out = New-Object System.Drawing.Bitmap $tw, $th
  $g = [System.Drawing.Graphics]::FromImage($out)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear([System.Drawing.Color]::White)
  $g.DrawImage($image, (New-Object System.Drawing.Rectangle 0, 0, $tw, $th), $sx, $sy, $sw, $sh, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $out.Save($to, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  $out.Dispose()
} finally { $image.Dispose() }`;
	await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
		timeout: 30_000,
		windowsHide: true,
		env: { ...process.env, SPACES_FROM: from, SPACES_TO: to, SPACES_SIDE: String(change.side ?? 0), SPACES_SQUARE: String(change.square ?? 0) },
	});
}
export const UPLOADS = join(HOME, "uploads");

/** The person's own files handed to the app in this run (picked or dropped): a page may save over or beside them. */
const handed = new Set<string>();
export const handedOver = (): ReadonlySet<string> => handed;
/** Pictures made smaller for the model, which neither needs nor accepts a camera's full size. */
const FOR_MODEL = join(UPLOADS, ".model");
const TILES = join(UPLOADS, ".tile");
/** The side of a tile, in pixels: a 56-point tile on a display of any density. */
const TILE = 224;
/** The longest side of a picture sent to the model, in pixels. */
const SIDE = 1568;
/**
 * The largest file copied into the uploads, and the largest a device can send with its bytes. A larger file of this
 * computer, or a folder, is attached where it is instead (`keep`).
 */
export const LIMIT = 100 * 1024 * 1024;

/** The formats the window draws. */
const DRAWN = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tiff", ".tif"]);
/** Pictures the window cannot draw, kept as JPEG instead. */
const CONVERTED = new Set([".heic", ".heif", ".avif"]);

export type Upload = {
	/** What a view passes to `image(...)` and sends back with a message: `uploads/<file>`. */
	readonly src: string;
	/** The name the person knows it by. */
	readonly name: string;
	/** Where it is on this Mac, for the agent's tools. */
	readonly path: string;
	readonly image: boolean;
	/** A picture cut square and small, for a tile: `uploads/tile/<file>`. */
	readonly tile?: string;
	readonly size: number;
	/** A folder, attached where it is. */
	readonly folder?: true;
	/** Where the person's own file is, when it was just handed over: what they chose or dropped, before the copy. */
	readonly from?: string;
};

/** The upload a `src` names, or undefined when there is no such file. */
export function upload(src: string): Upload | undefined {
	const file = basename(src);
	if (src !== `uploads/${file}` || file.startsWith(".")) return undefined;
	const kept = join(UPLOADS, file);
	// A link whose file was moved or deleted since is no upload any more.
	if (!existsSync(kept)) return undefined;
	// What was attached where it is (`keep`): the agent is told the person's own path, not the link's.
	const path = lstatSync(kept).isSymbolicLink() ? realpathSync(kept) : kept;
	const folder = statSync(path).isDirectory();
	const image = !folder && DRAWN.has(extname(file).toLowerCase());
	return {
		src,
		name: file.replace(/^[0-9a-f]{8}-/, ""),
		path,
		image,
		...(image && existsSync(join(TILES, `${file}.jpg`)) ? { tile: `uploads/tile/${file}.jpg` } : {}),
		size: folder ? 0 : statSync(path).size,
		...(folder ? { folder: true as const } : {}),
	};
}

/** Turns a picture the window cannot draw into a JPEG in the uploads; false when it cannot, leaving nothing behind. */
async function converted(path: string, file: string): Promise<boolean> {
	try {
		await picture(path, join(UPLOADS, file), {});
		return existsSync(join(UPLOADS, file));
	} catch (error) {
		console.error(`${path} could not be turned into JPEG, kept as it is: ${String(error)}`);
		rmSync(join(UPLOADS, file), { force: true });
		return false;
	}
}

/** Cuts the square middle of a picture, small, for the tile that stands for it. A picture that cannot be cut has none. */
async function cutTile(file: string): Promise<void> {
	try {
		mkdirSync(TILES, { recursive: true });
		const path = join(UPLOADS, file);
		const tile = join(TILES, `${file}.jpg`);
		await picture(path, tile, { square: TILE });
	} catch (error) {
		console.error(`no tile for ${file}: ${String(error)}`);
	}
}

/**
 * Copies files into the uploads and returns them. A folder, or a file too large to copy, is attached where it is: a
 * link in the uploads to the person's own, which the agent reads at its real path. Nothing is copied and there is no
 * limit, but the attachment is gone when the original is moved or deleted. Until 2026-11-28 both were left out
 * without a word, so a 4 GB video or a project folder dropped on the window simply did not attach. Where a link
 * cannot be made (Windows without the right to), it is still left out.
 */
export async function keep(paths: readonly string[]): Promise<Upload[]> {
	mkdirSync(UPLOADS, { recursive: true });
	const kept: Upload[] = [];
	for (const path of paths) {
		const stat = statSync(path, { throwIfNoEntry: false });
		if (stat === undefined || !(stat.isFile() || stat.isDirectory())) continue;
		const extension = stat.isDirectory() ? "" : extname(path);
		// The stored name is the name the person knows it by (`upload` reads it back), so only what a file system or an
		// address cannot hold is replaced: commas, brackets and apostrophes stay (until 2026-11-28 everything but
		// letters, digits and "._ -" became "-", and "Q3 report, v2 (final).pdf" was shown as "Q3 report- v2 -final-.pdf").
		const stem = basename(path, extension).replace(/[\p{Cc}/\\:*?"<>|#%`$]+/gu, "-").replace(/^\.+/, "").slice(0, 80) || "file";
		const id = randomBytes(4).toString("hex");
		if (stat.isDirectory() || stat.size > LIMIT) {
			const file = `${id}-${stem}${extension.toLowerCase()}`;
			try {
				symlinkSync(realpathSync(path), join(UPLOADS, file));
			} catch (error) {
				console.error(`${path} could not be attached where it is: ${String(error)}`);
				continue;
			}
			kept.push({ ...(upload(`uploads/${file}`) as Upload), from: path });
			handed.add(path);
			continue;
		}
		try {
			if (CONVERTED.has(extension.toLowerCase()) && (await converted(path, `${id}-${stem}.jpg`))) {
				const file = `${id}-${stem}.jpg`;
				await cutTile(file);
				kept.push({ ...(upload(`uploads/${file}`) as Upload), from: path });
			} else {
				// A picture that could not be turned into JPEG (damaged, or a HEIC where the system has no reader for it)
				// is kept as it is, a file the agent can still be handed.
				const file = `${id}-${stem}${extension.toLowerCase()}`;
				copyFileSync(path, join(UPLOADS, file));
				if (DRAWN.has(extension.toLowerCase())) await cutTile(file);
				kept.push({ ...(upload(`uploads/${file}`) as Upload), from: path });
			}
			handed.add(path);
		} catch (error) {
			// One file that cannot be read is left out, not every file handed over with it.
			console.error(`${path} could not be kept: ${String(error)}`);
		}
	}
	return kept;
}

/**
 * Keeps files a phone sent with their bytes (its photos, `host.photos`), as `keep` keeps files on this Mac: a phone
 * has no path the Mac can read. Each is written under its own name, without any folder it names, and kept from
 * there; what is too large or not base64 is left out.
 */
export async function receive(files: readonly { name: string; data: string }[]): Promise<Upload[]> {
	return receiveBytes(
		files.flatMap((file) =>
			file.data.length > (LIMIT / 3) * 4 + 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data) ? [] : [{ name: file.name, bytes: Buffer.from(file.data, "base64") }],
		),
	);
}

/** Files coming in pieces (`files.piece`), by who sends them and the operation: each one's base64 length so far. */
const pieces = new Map<string, { folder: string; lengths: Map<number, number>; at: number }>();
const forget = (key: string): void => {
	const one = pieces.get(key);
	if (one !== undefined) rmSync(one.folder, { recursive: true, force: true });
	pieces.delete(key);
};

/**
 * Takes the next piece of a file's base64 and answers how much of it is here. A piece that does not follow what is here
 * is not written: the answer says where to go on from, after a lost reply or a restart.
 */
export function receivePiece(key: string, file: number, at: number, data: string): number {
	// What was given up is not told: an hour with nothing new is over.
	for (const [other, one] of pieces) if (Date.now() - one.at > 3_600_000) forget(other);
	if (!Number.isInteger(file) || file < 0 || file > 99) throw new Error("Which file?");
	let mine = pieces.get(key);
	const had = mine?.lengths.get(file) ?? 0;
	if (data === "" || at !== had) return had;
	if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Error("That is not a piece of a file.");
	if (had + data.length > (LIMIT / 3) * 4 + 4) throw new Error("That file is too large.");
	if (mine === undefined) pieces.set(key, (mine = { folder: mkdtempSync(join(tmpdir(), "spaces-pieces-")), lengths: new Map(), at: 0 }));
	appendFileSync(join(mine.folder, String(file)), Buffer.from(data, "base64"));
	mine.at = Date.now();
	mine.lengths.set(file, had + data.length);
	return had + data.length;
}

/** Keeps the files whose pieces are all here, each given with the length of its base64. */
export async function receivePieces(key: string, files: readonly { name: string; length: number }[]): Promise<Upload[]> {
	const mine = pieces.get(key);
	if (mine === undefined || files.some((file, at) => mine.lengths.get(at) !== file.length)) throw new Error("Not all of the files arrived.");
	const kept = await receiveBytes(files.map((file, at) => ({ name: file.name, bytes: readFileSync(join(mine.folder, String(at))) })));
	forget(key);
	return kept;
}

/** Keeps files given as their bytes (what a phone sent, what a space's page made), as `keep` keeps a file. */
export async function receiveBytes(files: readonly { name: string; bytes: Buffer }[]): Promise<Upload[]> {
	const folder = mkdtempSync(join(tmpdir(), "spaces-received-"));
	try {
		const paths: string[] = [];
		for (const [at, file] of files.entries()) {
			if (file.bytes.length > LIMIT) continue;
			const name = basename(file.name).replace(/^\.+/, "") || `file-${at}`;
			// A folder each, so two of the same name do not meet and each keeps its name.
			mkdirSync(join(folder, String(at)));
			const path = join(folder, String(at), name);
			writeFileSync(path, file.bytes);
			paths.push(path);
		}
		// Kept from a folder that is gone in a moment: nothing of the person's own is where `from` would say.
		return (await keep(paths)).map(({ from: _from, ...kept }) => kept);
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
}

/** A picture as the model takes it: a JPEG no larger than it can use, in base64. */
export async function forModel(file: Upload): Promise<{ type: "image"; data: string; mimeType: string }> {
	mkdirSync(FOR_MODEL, { recursive: true });
	const small = join(FOR_MODEL, `${basename(file.path)}.jpg`);
	if (!existsSync(small))
		await picture(file.path, small, { side: SIDE });
	return { type: "image", data: readFileSync(small).toString("base64"), mimeType: "image/jpeg" };
}

type Picked = { readonly paths?: readonly string[]; readonly error?: string };
const waiting = new Map<number, (answer: Picked) => void>();
let asked = 0;

/** What the window's dialog answered. */
export function picked(n: number, answer: Picked): void {
	waiting.get(n)?.(answer);
	waiting.delete(n);
}

/**
 * Opens the system's dialog for choosing files and keeps what the person chose. Resolves with nothing when they
 * closed it. The dialog stays open as long as they need, so nothing here gives up on it.
 */
export async function pick(options: { multiple?: boolean; prompt?: string }): Promise<Upload[]> {
	return keep(await choose(options));
}

/**
 * Opens the same dialog and resolves with the paths chosen, where they are, keeping nothing: for Settings, which
 * points the app at the person's own files and folders. `directories` chooses folders instead of files.
 */
export async function choose(options: { multiple?: boolean; prompt?: string; directories?: boolean }): Promise<string[]> {
	// The dialog is this computer's window's: a window on another device opens its own (`host.pick`) and sends the files.
	onlyHere("The file dialog");
	const n = ++asked;
	const answer = await new Promise<Picked>((resolve) => {
		waiting.set(n, resolve);
		publish("host/pick", { n, multiple: options.multiple ?? true, prompt: options.prompt ?? null, directories: options.directories === true });
	});
	if (answer.error !== undefined) throw new Error(answer.error);
	return [...(answer.paths ?? [])];
}

/**
 * A picture the chat shows (`chat.ts`): a copy in the uploads, which the window may draw, and its size in pixels, so
 * it is laid out at its shape before it loads.
 */
export type Picture = { readonly src: string; readonly width: number; readonly height: number };

/** The most a picture the agent shows may weigh. */
const PICTURE_LIMIT = 30 * 1024 * 1024;
/** Pictures already copied, by where they are and when they last changed. */
const pictured = new Map<string, Picture | null>();

/**
 * The picture a reference in the agent's text names (`![](…)`): an absolute path, `~/…` or a `file://` URL to a
 * picture on this Mac, copied into the uploads once. Undefined for anything else, a web address among them.
 */
export function pictureAt(reference: string): Picture | undefined {
	let path = reference.trim().replace(/^<|>$/g, "");
	try {
		if (path.startsWith("file://")) path = fileURLToPath(path);
		else if (path.startsWith("~/")) path = join(homedir(), path.slice(2));
		else path = decodeURI(path);
	} catch {
		return undefined;
	}
	if (!isAbsolute(path) || !DRAWN.has(extname(path).toLowerCase())) return undefined;
	const stat = statSync(path, { throwIfNoEntry: false });
	if (stat === undefined || !stat.isFile() || stat.size > PICTURE_LIMIT) return undefined;
	const key = `${path}:${stat.mtimeMs}:${stat.size}`;
	if (!pictured.has(key)) {
		const bytes = readFileSync(path);
		pictured.set(key, keepPicture(bytes, extname(path).toLowerCase()) ?? null);
	}
	return pictured.get(key) ?? undefined;
}

/** A picture a tool returned (a screenshot, a picture it read), as base64 of `mimeType`, kept in the uploads. */
export function pictureOf(data: string, mimeType: string): Picture | undefined {
	const extension = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" }[mimeType];
	if (extension === undefined) return undefined;
	const key = `data:${createHash("sha1").update(data).digest("hex")}`;
	if (!pictured.has(key)) pictured.set(key, keepPicture(Buffer.from(data, "base64"), extension) ?? null);
	return pictured.get(key) ?? undefined;
}

/** Writes a picture into the uploads under a name its bytes give it, once, and reads its size. */
function keepPicture(bytes: Buffer, extension: string): Picture | undefined {
	const size = sizeOf(bytes);
	if (size === undefined) return undefined;
	const file = `shown-${createHash("sha1").update(bytes).digest("hex").slice(0, 16)}${extension}`;
	const path = join(UPLOADS, file);
	if (!existsSync(path)) {
		mkdirSync(UPLOADS, { recursive: true });
		writeFileSync(path, bytes);
	}
	return { src: `uploads/${file}`, ...size };
}

/** The width and height of a PNG, JPEG, GIF or WebP from its first bytes, or undefined. */
export function sizeOf(bytes: Buffer): { width: number; height: number } | undefined {
	if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
	if (bytes.length >= 10 && bytes.toString("latin1", 0, 3) === "GIF") return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
	if (bytes.length >= 30 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") {
		const kind = bytes.toString("latin1", 12, 16);
		if (kind === "VP8X") return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
		if (kind === "VP8 ") return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
		if (kind === "VP8L") {
			const bits = bytes.readUInt32LE(21);
			return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
		}
		return undefined;
	}
	if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
		// The first start-of-frame segment holds the size.
		let at = 2;
		while (at + 9 < bytes.length) {
			if (bytes[at] !== 0xff) return undefined;
			const marker = bytes[at + 1] as number;
			const length = bytes.readUInt16BE(at + 2);
			if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
				return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
			at += 2 + length;
		}
		return undefined;
	}
	return undefined;
}
