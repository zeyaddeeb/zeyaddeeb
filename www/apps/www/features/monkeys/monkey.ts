import { type Digit, KEYS } from "./keys";

export const SHEET_DIGITS = 47;

export function seeded(seed: number) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export function strike(random: () => number): Digit {
	return KEYS[Math.min(KEYS.length - 1, Math.floor(random() * KEYS.length))]
		.digit;
}

export type Verdict =
	| "satisfactory"
	| "stuck"
	| "silent"
	| "unknown"
	| "clash"
	| "malformed";

export function nextSheet(verdict: Verdict, digits: number) {
	if (digits >= SHEET_DIGITS) return true;
	return verdict !== "stuck";
}

export interface Tally {
	presses: number;
	jammed: number;
	numbers: number;
	machines: number;
	listed: number;
	best: number | null;
}

export const EMPTY_TALLY: Tally = {
	presses: 0,
	jammed: 0,
	numbers: 0,
	machines: 0,
	listed: 0,
	best: null,
};

export function counted(
	tally: Tally,
	verdict: Verdict,
	row: number | null,
): Tally {
	const listed = verdict === "satisfactory";
	return {
		...tally,
		numbers: tally.numbers + 1,
		machines: tally.machines + (verdict === "clash" ? 0 : 1),
		listed: tally.listed + (listed ? 1 : 0),
		best:
			listed && row !== null
				? tally.best === null
					? row
					: Math.min(tally.best, row)
				: tally.best,
	};
}

export function odds(digits: number) {
	return digits * Math.log10(KEYS.length);
}
