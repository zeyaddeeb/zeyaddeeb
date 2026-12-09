import { Drafter, type LaidBolt } from "./cloth";

export const WIDTH = 100;
const GAP = 1.6;
const SPLIT = 9;

export const THREADS = ["own", "head", "copier", "thrown"] as const;

export type Thread = (typeof THREADS)[number];

export interface Woven {
	even: Record<Thread, string>;
	odd: Record<Thread, string>;
	heading: string;
}

const fixed = (n: number) => Math.round(n * 100) / 100;

const rect = (x: number, y: number, w: number, h: number) =>
	w > 0 && h > 0
		? `M${fixed(x)} ${fixed(y)}h${fixed(w)}v${fixed(h)}h${fixed(-w)}z`
		: "";

export function weave(bolt: LaidBolt, offset: number): Woven {
	const empty = () => ({
		own: [] as string[],
		head: [] as string[],
		copier: [] as string[],
		thrown: [] as string[],
	});
	const sides = [empty(), empty()];

	for (const pick of bolt.picks) {
		const parts = sides[pick.index % 2];
		const y = offset + pick.start;
		const h = pick.end - pick.start;
		if (h <= 0) continue;
		const cells = pick.kept + pick.own + pick.thrown;
		const cell = WIDTH / cells;
		const kept = pick.drafter === Drafter.Copier ? parts.copier : parts.head;
		const runs: [string[], number][] = [
			[kept, pick.kept],
			[parts.own, pick.own],
			[parts.thrown, pick.thrown],
		];
		let x = 0;
		for (const [into, count] of runs) {
			if (count === 0) continue;
			if (cell >= SPLIT) {
				for (let i = 0; i < count; i++) {
					into.push(rect(x + GAP / 2, y, cell - GAP, h));
					x += cell;
				}
			} else {
				into.push(rect(x + GAP / 2, y, count * cell - GAP, h));
				x += count * cell;
			}
		}
	}

	const joined = (side: ReturnType<typeof empty>) =>
		Object.fromEntries(THREADS.map((t) => [t, side[t].join("")])) as Record<
			Thread,
			string
		>;

	return {
		even: joined(sides[0]),
		odd: joined(sides[1]),
		heading: rect(0, 0, WIDTH, offset),
	};
}

export function ticks(total: number) {
	const step = total > 40_000 ? 10_000 : total > 16_000 ? 5_000 : 2_000;
	const out: number[] = [];
	for (let t = 0; t <= total; t += step) out.push(t);
	return out;
}
