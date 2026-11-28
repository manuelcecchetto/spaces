// A QR code of a short text, for Settings › Phone to show the link that pairs an iPhone (`remote.ts`): the iPhone's
// Camera reads it and opens Spaces with the link. Byte mode, medium error correction, the smallest version the text
// fits, and of the eight masks the one with the lowest penalty (ISO/IEC 18004). The code is its rows, each a string of
// "1" for a dark module and "0" for a light one, without the quiet zone around it, which whoever draws it adds.

/** Error correction codewords per block, and blocks, at level M, by version (index 0 is unused). */
const ECC_PER_BLOCK = [
	-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
	28, 28, 28, 28,
];
const BLOCKS = [
	-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47,
	49,
];
/** Level M in the format information. */
const LEVEL_M = 0;

/** The modules of a version that hold data and error correction, not the fixed patterns. */
function rawModules(version: number): number {
	let modules = (16 * version + 128) * version + 64;
	if (version >= 2) {
		const align = Math.floor(version / 7) + 2;
		modules -= (25 * align - 10) * align - 55;
		if (version >= 7) modules -= 36;
	}
	return modules;
}

function dataCodewords(version: number): number {
	return Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[version] * BLOCKS[version];
}

/** Multiplication in GF(2^8) modulo x^8 + x^4 + x^3 + x^2 + 1. */
function multiply(x: number, y: number): number {
	let z = 0;
	for (let i = 7; i >= 0; i--) {
		z = (z << 1) ^ ((z >>> 7) * 0x11d);
		z ^= ((y >>> i) & 1) * x;
	}
	return z & 0xff;
}

/** The Reed-Solomon generator of `degree`, without its leading coefficient. */
function divisor(degree: number): number[] {
	const result = new Array<number>(degree).fill(0);
	result[degree - 1] = 1;
	let root = 1;
	for (let i = 0; i < degree; i++) {
		for (let j = 0; j < degree; j++) {
			result[j] = multiply(result[j], root);
			if (j + 1 < degree) result[j] ^= result[j + 1];
		}
		root = multiply(root, 0x02);
	}
	return result;
}

function remainder(data: number[], generator: number[]): number[] {
	const result = new Array<number>(generator.length).fill(0);
	for (const byte of data) {
		const factor = byte ^ (result.shift() as number);
		result.push(0);
		generator.forEach((coefficient, i) => (result[i] ^= multiply(coefficient, factor)));
	}
	return result;
}

/** The data codewords split into blocks, each followed by its error correction, interleaved. */
function interleave(data: number[], version: number): number[] {
	const blocks = BLOCKS[version];
	const eccLength = ECC_PER_BLOCK[version];
	const raw = Math.floor(rawModules(version) / 8);
	const short = blocks - (raw % blocks);
	const shortLength = Math.floor(raw / blocks);
	const generator = divisor(eccLength);
	const all: number[][] = [];
	for (let i = 0, k = 0; i < blocks; i++) {
		const block = data.slice(k, k + shortLength - eccLength + (i < short ? 0 : 1));
		k += block.length;
		const ecc = remainder(block, generator);
		// A short block has a gap where the long ones have their last data codeword.
		if (i < short) block.push(0);
		all.push([...block, ...ecc]);
	}
	const result: number[] = [];
	for (let i = 0; i < all[0].length; i++) {
		all.forEach((block, j) => {
			if (i !== shortLength - eccLength || j >= short) result.push(block[i]);
		});
	}
	return result;
}

/** The text as data codewords of `version`: byte mode, its length, the bytes, the terminator and the padding. */
function encode(bytes: Uint8Array, version: number): number[] {
	const bits: number[] = [];
	const put = (value: number, length: number) => {
		for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
	};
	put(0b0100, 4);
	put(bytes.length, version <= 9 ? 8 : 16);
	for (const byte of bytes) put(byte, 8);
	const capacity = dataCodewords(version) * 8;
	put(0, Math.min(4, capacity - bits.length));
	put(0, (8 - (bits.length % 8)) % 8);
	for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);
	const codewords: number[] = [];
	for (let i = 0; i < bits.length; i += 8) codewords.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
	return codewords;
}

function alignmentPositions(version: number): number[] {
	if (version === 1) return [];
	const count = Math.floor(version / 7) + 2;
	const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
	const result = [6];
	for (let position = version * 4 + 10; result.length < count; position -= step) result.splice(1, 0, position);
	return result;
}

class Grid {
	readonly version: number;
	readonly size: number;
	readonly dark: boolean[][];
	readonly fixed: boolean[][];

	constructor(version: number) {
		this.version = version;
		this.size = version * 4 + 17;
		this.dark = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
		this.fixed = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
	}

	set(x: number, y: number, dark: boolean): void {
		this.dark[y][x] = dark;
		this.fixed[y][x] = true;
	}

	patterns(): void {
		const size = this.size;
		for (let i = 0; i < size; i++) {
			this.set(6, i, i % 2 === 0);
			this.set(i, 6, i % 2 === 0);
		}
		for (const [cx, cy] of [
			[3, 3],
			[size - 4, 3],
			[3, size - 4],
		]) {
			for (let dy = -4; dy <= 4; dy++) {
				for (let dx = -4; dx <= 4; dx++) {
					const x = cx + dx;
					const y = cy + dy;
					const distance = Math.max(Math.abs(dx), Math.abs(dy));
					if (x >= 0 && x < size && y >= 0 && y < size) this.set(x, y, distance !== 2 && distance !== 4);
				}
			}
		}
		const positions = alignmentPositions(this.version);
		const last = positions.length - 1;
		positions.forEach((x, i) =>
			positions.forEach((y, j) => {
				// Not where a finder pattern is.
				if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
				for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) this.set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
			}),
		);
		this.format(0);
		if (this.version >= 7) {
			let rem = this.version;
			for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
			const bits = (this.version << 12) | rem;
			for (let i = 0; i < 18; i++) {
				const bit = ((bits >>> i) & 1) !== 0;
				const a = size - 11 + (i % 3);
				const b = Math.floor(i / 3);
				this.set(a, b, bit);
				this.set(b, a, bit);
			}
		}
	}

	/** The level and the mask, in both of their places, and the dark module beside the bottom left finder. */
	format(mask: number): void {
		const data = (LEVEL_M << 3) | mask;
		let rem = data;
		for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
		const bits = ((data << 10) | rem) ^ 0x5412;
		const bit = (i: number) => ((bits >>> i) & 1) !== 0;
		const size = this.size;
		for (let i = 0; i <= 5; i++) this.set(8, i, bit(i));
		this.set(8, 7, bit(6));
		this.set(8, 8, bit(7));
		this.set(7, 8, bit(8));
		for (let i = 9; i < 15; i++) this.set(14 - i, 8, bit(i));
		for (let i = 0; i < 8; i++) this.set(size - 1 - i, 8, bit(i));
		for (let i = 8; i < 15; i++) this.set(8, size - 15 + i, bit(i));
		this.set(8, size - 8, true);
	}

	/** The codewords in the zigzag of two columns, from the bottom right, around the fixed patterns. */
	place(codewords: number[]): void {
		const size = this.size;
		let i = 0;
		for (let right = size - 1; right >= 1; right -= 2) {
			if (right === 6) right = 5;
			for (let vertical = 0; vertical < size; vertical++) {
				for (let j = 0; j < 2; j++) {
					const x = right - j;
					const upward = ((right + 1) & 2) === 0;
					const y = upward ? size - 1 - vertical : vertical;
					if (!this.fixed[y][x] && i < codewords.length * 8) {
						this.dark[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
						i++;
					}
				}
			}
		}
	}

	mask(mask: number): void {
		for (let y = 0; y < this.size; y++) {
			for (let x = 0; x < this.size; x++) {
				if (this.fixed[y][x]) continue;
				const flip = [
					(x + y) % 2 === 0,
					y % 2 === 0,
					x % 3 === 0,
					(x + y) % 3 === 0,
					(Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
					((x * y) % 2) + ((x * y) % 3) === 0,
					(((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
					(((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
				][mask];
				if (flip) this.dark[y][x] = !this.dark[y][x];
			}
		}
	}

	/** How hard the code is to read: long runs, blocks, finder-like patterns and an uneven share of dark. */
	penalty(): number {
		const size = this.size;
		let score = 0;
		const lines: boolean[][] = [...this.dark, ...this.dark.map((_, x) => this.dark.map((row) => row[x]))];
		for (const line of lines) {
			let run = 1;
			for (let i = 1; i <= size; i++) {
				if (i < size && line[i] === line[i - 1]) run++;
				else {
					if (run >= 5) score += 3 + (run - 5);
					run = 1;
				}
			}
			const text = line.map((dark) => (dark ? "1" : "0")).join("");
			for (const pattern of ["10111010000", "00001011101"]) {
				for (let at = text.indexOf(pattern); at >= 0; at = text.indexOf(pattern, at + 1)) score += 40;
			}
		}
		for (let y = 0; y + 1 < size; y++) {
			for (let x = 0; x + 1 < size; x++) {
				const color = this.dark[y][x];
				if (color === this.dark[y][x + 1] && color === this.dark[y + 1][x] && color === this.dark[y + 1][x + 1]) score += 3;
			}
		}
		const dark = this.dark.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
		const total = size * size;
		score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
		return score;
	}
}

/** The QR code of `text`, as rows of "1" (dark) and "0" (light). Throws for a text longer than a code holds. */
export function qr(text: string): string[] {
	const bytes = new TextEncoder().encode(text);
	let version = 1;
	while (version <= 40 && 4 + (version <= 9 ? 8 : 16) + bytes.length * 8 > dataCodewords(version) * 8) version++;
	if (version > 40) throw new Error("too long for a QR code");
	const codewords = interleave(encode(bytes, version), version);
	let best: Grid | undefined;
	let lowest = Infinity;
	for (let mask = 0; mask < 8; mask++) {
		const grid = new Grid(version);
		grid.patterns();
		grid.place(codewords);
		grid.mask(mask);
		grid.format(mask);
		const score = grid.penalty();
		if (score < lowest) {
			lowest = score;
			best = grid;
		}
	}
	return (best as Grid).dark.map((row) => row.map((dark) => (dark ? "1" : "0")).join(""));
}
