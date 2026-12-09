import {
	CHARS_PER_TOKEN,
	choose,
	type Memory,
	MIN_CHARS,
	type Quote,
	quote,
	RULE,
	type Rule,
	SITE_IDS,
	SITES,
	type Site,
	type SiteId,
} from "./rule";

export interface Turn {
	ask: number;
	answer: number;
	says: string;
}

export const TURNS: Turn[] = [
	{ ask: 3400, answer: 420, says: "Tools, a system prompt and a file" },
	{ ask: 180, answer: 650, says: "A follow-up question" },
	{ ask: 2600, answer: 380, says: "A failing test’s log" },
	{ ask: 240, answer: 900, says: "Asks for the fix" },
	{ ask: 3900, answer: 520, says: "A second file" },
	{ ask: 150, answer: 700, says: "One more question" },
	{ ask: 1800, answer: 450, says: "The test log again" },
	{ ask: 300, answer: 1100, says: "Asks for a summary" },
];

export const LINES = [0, 30, 60, 120, 300] as const;

export type Line = (typeof LINES)[number];

export type Lines = Record<SiteId, Line>;

export const STORY: Lines[] = [
	{ aws: 0, gcp: 0 },
	{ aws: 0, gcp: 0 },
	{ aws: 60, gcp: 0 },
	{ aws: 0, gcp: 0 },
	{ aws: 0, gcp: 30 },
	{ aws: 0, gcp: 0 },
	{ aws: 120, gcp: 0 },
	{ aws: 0, gcp: 0 },
];

export type Speed = "amx" | "plain";

export const PLAIN_SPEED = 40;

export function sitesFor(speed: Speed): Record<SiteId, Site> {
	if (speed === "amx") return SITES;
	return {
		aws: { ...SITES.aws, speed: PLAIN_SPEED },
		gcp: { ...SITES.gcp, speed: PLAIN_SPEED },
	};
}

export function prompts(turns: Turn[] = TURNS) {
	const out: number[] = [];
	let before = 0;
	for (const turn of turns) {
		out.push(before + turn.ask);
		before += turn.ask + turn.answer;
	}
	return out;
}

export interface Step {
	index: number;
	tokens: number;
	chars: number;
	lines: Lines;
	memory: Memory;
	quotes: Quote[];
	chosen: Quote;
}

export function walk(
	lines: Lines[],
	speed: Speed,
	turns: Turn[] = TURNS,
	rule: Rule = RULE,
): Step[] {
	const sites = sitesFor(speed);
	const tokens = prompts(turns);
	const steps: Step[] = [];
	let last: SiteId | null = null;
	const saved: Partial<Record<SiteId, number>> = {};

	tokens.forEach((count, index) => {
		const chars = count * CHARS_PER_TOKEN;
		const line = lines[index] ?? { aws: 0, gcp: 0 };
		const warm: Partial<Record<SiteId, number>> = {};
		if (last !== null && line[last] === 0) {
			warm[last] = tokens[index - 1] * CHARS_PER_TOKEN;
		}
		const memory: Memory = { warm, saved: { ...saved } };
		const quotes = SITE_IDS.map((site) =>
			quote(chars, site, memory, line[site], sites, rule),
		);
		const chosen = choose(quotes);
		steps.push({
			index,
			tokens: count,
			chars,
			lines: line,
			memory,
			quotes,
			chosen,
		});
		last = chosen.site;
		if (chars >= MIN_CHARS) saved[chosen.site] = chars;
	});

	return steps;
}
