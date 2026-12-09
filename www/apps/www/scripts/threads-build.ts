import { readFileSync, writeFileSync } from "node:fs";
import type { RawPass, RawRecording } from "../features/threads/raw";
import { REQUESTS, type RequestId } from "../features/threads/requests";

const dir = "features/threads/recorded";
const END = 248046;

const read = (name: string): RawRecording[] =>
	JSON.parse(readFileSync(`${dir}/${name}.json`, "utf8"));

const production = read("production");
const replays = {
	copier: read("copier"),
	head: read("head"),
	both: read("both"),
};
const probes = read("probes");
const recall = read("recall");

const median = (values: number[]) => {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const round = (value: number, places = 1) => {
	const f = 10 ** places;
	return Math.round(value * f) / f;
};

const passes = (recordings: RawRecording[]) =>
	recordings.flatMap((r) => r.passes.slice(1));

const COPY = 4;
const isCopy = (p: RawPass) => p.drafted >= COPY;

const one = probes.map((r) => r.passes[1]?.ms).filter((ms) => ms !== undefined);

const measured = [...passes(production), ...passes(recall)];

const headSamples = [1, 2, 3].map((k) =>
	passes(production)
		.filter((p) => !isCopy(p) && p.drafted === k)
		.map((p) => p.ms),
);

const full = measured
	.filter((p) => isCopy(p) && p.kept === p.drafted && p.drafted === 64)
	.map((p) => p.ms);

const partial = measured
	.filter((p) => isCopy(p) && p.kept < p.drafted)
	.map((p) => ({ kept: p.kept, extra: p.ms - median(full) }));

function fit(points: { kept: number; extra: number }[]) {
	const n = points.length;
	const mx = points.reduce((s, p) => s + p.kept, 0) / n;
	const my = points.reduce((s, p) => s + p.extra, 0) / n;
	const sxx = points.reduce((s, p) => s + (p.kept - mx) ** 2, 0);
	const sxy = points.reduce((s, p) => s + (p.kept - mx) * (p.extra - my), 0);
	const slope = sxy / sxx;
	return { base: my - slope * mx, slope };
}

const replay = fit(partial);

const costs = {
	one: round(median(one)),
	head: headSamples.map((s) => round(median(s))),
	full: round(median(full)),
	replayBase: round(replay.base),
	replaySlope: round(replay.slope, 2),
	samples: {
		one: one.length,
		head: headSamples.map((s) => s.length),
		full: full.length,
		partial: partial.length,
	},
};

function timed(p: RawPass) {
	if (p.drafted === 0) return costs.one;
	if (!isCopy(p)) return costs.head[p.drafted - 1];
	const verify = costs.one + ((costs.full - costs.one) * p.drafted) / 64;
	if (p.kept === p.drafted) return verify;
	return verify + costs.replayBase + costs.replaySlope * p.kept;
}

type Drafter = 0 | 1 | 2;
type Pick = [Drafter, number, number, number, number];

interface Bolt {
	lengths: number[];
	picks: Pick[];
}

function trim(recording: RawRecording, keepEnd: boolean): RawPass[] {
	const out = recording.passes.map((p) => ({
		...p,
		tokens: [...p.tokens],
		pieces: [...p.pieces],
	}));
	if (keepEnd) return out;
	const last = out[out.length - 1];
	if (last.tokens[last.tokens.length - 1] === END) {
		last.tokens.pop();
		last.pieces.pop();
		if (!last.tokens.length) out.pop();
	}
	return out;
}

function bolt(list: RawPass[], retime: boolean): Bolt {
	const lengths = list.flatMap((p) => p.pieces.map((s) => s.length));
	const picks = list.map((p, i): Pick => {
		const drafter: Drafter = p.drafted === 0 ? 0 : isCopy(p) ? 2 : 1;
		const own = p.tokens.length - p.kept;
		const ms = i === 0 ? 0 : retime ? timed(p) : p.ms;
		return [drafter, p.kept, own, p.drafted - p.kept, round(ms)];
	});
	return { lengths, picks };
}

const seconds = (b: Bolt) => b.picks.reduce((s, p) => s + p[4], 0) / 1000;
const tokens = (b: Bolt) => b.picks.reduce((s, p) => s + p[1] + p[2], 0);

const cloths = REQUESTS.map((request) => {
	const id: RequestId = request.id;
	const prod = production.find((r) => r.request === id);
	if (!prod) throw new Error(`${id}: no production recording`);
	const ended = prod.passes.at(-1)?.tokens.at(-1) === END;
	const kept = trim(prod, true);
	const text = kept.flatMap((p) => p.pieces).join("");

	const forced = (source: keyof typeof replays) => {
		const r = replays[source].find((x) => x.request === id);
		if (!r) throw new Error(`${id}: no ${source} replay`);
		const list = trim(r, ended);
		if (list.flatMap((p) => p.pieces).join("") !== text) {
			throw new Error(`${id}: ${source} replay text differs`);
		}
		return list;
	};

	const off: Bolt = {
		lengths: kept.flatMap((p) => p.pieces.map((s) => s.length)),
		picks: kept.flatMap((p, i) =>
			p.tokens.map(
				(_, j): Pick => [0, 0, 1, 0, i === 0 && j === 0 ? 0 : costs.one],
			),
		),
	};

	const bolts = {
		off,
		copier: bolt(forced("copier"), true),
		head: bolt(forced("head"), true),
		both: bolt(kept, false),
	};

	const check = bolt(forced("both"), true);

	for (const [name, b] of Object.entries(bolts)) {
		const sum = b.lengths.reduce((s, n) => s + n, 0);
		if (sum !== text.length)
			throw new Error(`${id} ${name}: lengths ${sum} vs ${text.length}`);
		if (tokens(b) !== b.lengths.length)
			throw new Error(
				`${id} ${name}: pick tokens ${tokens(b)} vs ${b.lengths.length}`,
			);
	}

	console.log(
		`${id.padEnd(8)} ${Object.entries(bolts)
			.map(([name, b]) => `${name} ${seconds(b).toFixed(1)}s/${b.picks.length}`)
			.join(
				"  ",
			)}  | replay both ${seconds(check).toFixed(1)}s/${check.picks.length}`,
	);

	const same = (a: number[], b: number[]) =>
		a.length === b.length && a.every((n, i) => n === b[i]);
	const pack = (b: Bolt) => ({
		...(same(b.lengths, off.lengths) ? {} : { lengths: b.lengths }),
		picks: b.picks.flat(),
	});

	return {
		id,
		promptTokens: prod.promptTokens,
		promptMs: round(prod.promptMs),
		ended,
		text,
		lengths: off.lengths,
		bolts: {
			copier: pack(bolts.copier),
			head: pack(bolts.head),
			both: pack(bolts.both),
		},
		check: { seconds: round(seconds(check), 2), picks: check.picks.length },
	};
});

const recordedAt = production[0].recordedAt.slice(0, 10);

writeFileSync(
	"features/threads/cloth-data.ts",
	`import type { ClothData } from "./cloth";\n\nexport const RECORDED_AT = ${JSON.stringify(recordedAt)};\n\nexport const COSTS = ${JSON.stringify(costs)} as const;\n\nexport const CLOTHS: ClothData[] = ${JSON.stringify(cloths)};\n`,
);

console.log("costs", JSON.stringify(costs));
