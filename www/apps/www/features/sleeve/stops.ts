import { FACTS, TICKS_BEFORE } from "./groove-data";

export interface Stop {
	side: "one" | "two";
	frame: number;
	wait: number;
	own: (number | null)[];
	other: (number | null)[];
}

export interface Dot {
	ms: number;
	off: number;
}

const heard = (values: (number | null)[]) => values.filter((v) => v !== null);

export function median(values: number[]) {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = sorted.length >> 1;

	return sorted.length % 2
		? sorted[middle]
		: (sorted[middle - 1] + sorted[middle]) / 2;
}

export function spread(values: number[]) {
	if (values.length < 2) return 0;

	const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
	const squares = values.reduce((sum, v) => sum + (v - mean) ** 2, 0);

	return Math.sqrt(squares / (values.length - 1));
}

export const dots = (line: (number | null)[]): Dot[] =>
	line.flatMap((off, i) =>
		off === null
			? []
			: [{ ms: (i - TICKS_BEFORE) * FACTS.pairMs, off: off / 1000 }],
	);

export function wobble(stop: Stop): Dot[] {
	const rest = median(heard(stop.own.slice(-15)));

	return dots(stop.own)
		.filter(({ ms }) => ms > 0)
		.map(({ ms, off }) => ({ ms, off: off - rest / 1000 }));
}

export function jump(stop: Stop) {
	return median(heard(stop.own.slice(-15))) / 1000;
}

export function steady(stop: Stop) {
	const before = heard(stop.other.slice(0, TICKS_BEFORE + 1));
	const after = heard(stop.other.slice(TICKS_BEFORE + 1));

	return before.length >= 8 && after.length >= 30;
}
