import { type Band, LEAK, RATE, TAU } from "./groove-data";

export const ROW_WIDTH = 0.00229;
export const PICTURE_ROWS = 540;
export const SHORTEST = 120;
export const LONGEST = 880;
export const TURN = 3.6 * RATE;

const STANDS = 0.05;
const NEAR = 1.5;
const LEANS = 12;

export type Verdict =
	| "upright"
	| "twice"
	| "half"
	| "near"
	| "leaning"
	| "noise"
	| "bars"
	| "voice";

export interface View {
	fold: number;
	anchor: number;
	columns: number;
	rows: number;
}

export const clampFold = (fold: number) =>
	Math.min(LONGEST, Math.max(SHORTEST, fold));

export const perTurn = (fold: number) => TURN / fold;

export const middleOf = (columns: number) => Math.floor(columns / 2);

export const columnsFor = (width: number, height: number) =>
	Math.max(2, Math.round(width / height / ROW_WIDTH));

export function unshade(samples: Float32Array) {
	const leak = Math.exp(-1 / (LEAK * RATE));
	const gain = 1 / (TAU * RATE);
	const out = new Float32Array(samples.length);
	let sum = 0;

	for (let i = 0; i < samples.length; i++) {
		sum = sum * leak + samples[i] * gain;
		out[i] = samples[i] + sum;
	}

	return out;
}

export function shades(from: [number, number, number], to: typeof from) {
	const table = new Uint32Array(256);

	for (let i = 0; i < 256; i++) {
		const [r, g, b] = from.map((v, c) =>
			Math.round(v + ((to[c] - v) * i) / 255),
		);

		table[i] = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
	}

	return table;
}

export function paint(
	samples: Float32Array,
	{ fold, anchor, columns, rows }: View,
	{ low, high }: Pick<Band, "low" | "high">,
	blend: number,
	table: Uint32Array,
	out: Uint32Array,
) {
	const middle = middleOf(columns);
	const step = fold / rows;
	const last = samples.length - 2;
	const sign = 1 - 2 * blend;
	const scale = (255 / (high - low)) * sign;
	const rest = 127.5 - 127.5 * sign;
	const blank = table[Math.round(255 * 0.5)];

	for (let c = 0; c < columns; c++) {
		const top = anchor + (c - middle) * fold;

		for (let r = 0, o = c; r < rows; r++, o += columns) {
			const at = top + r * step;
			const i = Math.floor(at);

			if (i < 0 || i > last) {
				out[o] = blank;
				continue;
			}

			const part = at - i;
			const value = samples[i] * (1 - part) + samples[i + 1] * part;
			const shade = (value - low) * scale + rest;

			out[o] = table[shade < 0 ? 0 : shade > 255 ? 255 : shade | 0];
		}
	}
}

export function lean(fold: number, band: Band) {
	const choices =
		band.kind === "tone"
			? [Math.max(1, Math.round(fold / band.fold))]
			: [0.5, 1, 2];
	const [times] = choices
		.map((k) => ({ k, off: Math.abs(fold / (k * band.fold) - 1) }))
		.sort((a, b) => a.off - b.off);

	return {
		times: times.k,
		turns: (fold / (times.k * band.fold) - 1) * PICTURE_ROWS,
	};
}

export function verdict(fold: number, band: Band): Verdict {
	if (band.kind === "voice") return "voice";

	const { times, turns } = lean(fold, band);
	const off = Math.abs(turns);

	if (band.kind === "tone") return off < NEAR ? "bars" : "leaning";
	if (off < STANDS)
		return times === 1 ? "upright" : times === 2 ? "twice" : "half";
	if (off < NEAR) return "near";

	return off < LEANS ? "leaning" : "noise";
}

export const pulled = (
	fold: number,
	column: number,
	columns: number,
	rowsMoved: number,
) => {
	const away = column - middleOf(columns);
	const arm = Math.sign(away || 1) * Math.max(40, Math.abs(away));

	return clampFold(fold - (rowsMoved * fold) / arm);
};

export function slide(from: number, to: number, fold: number, part: number) {
	const whole = Math.round((to - from) / fold);
	const rest = to - from - whole * fold;

	return from + Math.round(whole * part) * fold + rest * part;
}

export function bandAt(bands: Band[], at: number) {
	const found = bands.findIndex((band) => at < band.end);

	return found < 0 ? bands.length - 1 : found;
}
