import type { RequestId } from "./requests";

export type BoltId = "off" | "copier" | "head" | "both";

export const BOLTS: {
	id: BoltId;
	label: string;
	short: string;
}[] = [
	{ id: "off", label: "No guesses", short: "None" },
	{
		id: "copier",
		label: "Copier",
		short: "Copier",
	},
	{ id: "head", label: "Head", short: "Head" },
	{ id: "both", label: "Both", short: "Both" },
];

export const Drafter = { None: 0, Head: 1, Copier: 2 } as const;

export type Drafter = (typeof Drafter)[keyof typeof Drafter];

export type Pick = [
	drafter: Drafter,
	kept: number,
	own: number,
	thrown: number,
	ms: number,
];

export interface BoltData {
	lengths: number[];
	picks: Pick[];
}

export interface PackedBolt {
	lengths?: number[];
	picks: number[];
}

export interface ClothData {
	id: RequestId;
	promptTokens: number;
	promptMs: number;
	ended: boolean;
	text: string;
	lengths: number[];
	bolts: Record<Exclude<BoltId, "off">, PackedBolt>;
	check: { seconds: number; picks: number };
}

export function unpack(cloth: ClothData, id: BoltId, one: number): BoltData {
	if (id === "off") {
		return {
			lengths: cloth.lengths,
			picks: cloth.lengths.map(
				(_, i): Pick => [Drafter.None, 0, 1, 0, i === 0 ? 0 : one],
			),
		};
	}
	const packed = cloth.bolts[id];
	const picks: Pick[] = [];
	for (let i = 0; i < packed.picks.length; i += 5) {
		picks.push([
			packed.picks[i] as Drafter,
			packed.picks[i + 1],
			packed.picks[i + 2],
			packed.picks[i + 3],
			packed.picks[i + 4],
		]);
	}
	return { lengths: packed.lengths ?? cloth.lengths, picks };
}

export interface LaidPick {
	index: number;
	drafter: Drafter;
	kept: number;
	own: number;
	thrown: number;
	start: number;
	end: number;
	first: number;
	tokens: number;
}

export interface LaidBolt {
	id: BoltId;
	lengths: number[];
	picks: LaidPick[];
	starts: number[];
	ends: number[];
	total: number;
	tokens: number;
	kept: number;
	guessed: number;
}

export function lay(id: BoltId, data: BoltData): LaidBolt {
	const picks: LaidPick[] = [];
	const starts: number[] = [0];
	const ends: number[] = [];
	let time = 0;
	let token = 0;
	let char = 0;
	let kept = 0;
	let guessed = 0;

	data.picks.forEach(([drafter, k, own, thrown, ms], index) => {
		const tokens = k + own;
		const start = time;
		time += ms;
		picks.push({
			index,
			drafter,
			kept: k,
			own,
			thrown,
			start,
			end: time,
			first: token,
			tokens,
		});
		for (let i = 0; i < tokens; i++) {
			const length = data.lengths[token + i];
			starts.push(char + length);
			ends.push(time);
			char += length;
		}
		token += tokens;
		kept += k;
		guessed += k + thrown;
	});

	return {
		id,
		lengths: data.lengths,
		picks,
		starts,
		ends,
		total: time,
		tokens: token,
		kept,
		guessed,
	};
}

export function tokensBy(bolt: LaidBolt, time: number) {
	let lo = 0;
	let hi = bolt.ends.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (bolt.ends[mid] <= time) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

export function pickAt(bolt: LaidBolt, time: number) {
	let lo = 0;
	let hi = bolt.picks.length - 1;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (bolt.picks[mid].end < time) lo = mid + 1;
		else hi = mid;
	}
	return bolt.picks[lo];
}

export const threadCount = (bolt: LaidBolt) =>
	bolt.picks.length ? bolt.tokens / bolt.picks.length : 0;

export const perSecond = (bolt: LaidBolt) =>
	bolt.total > 0 ? (bolt.tokens * 1000) / bolt.total : 0;
