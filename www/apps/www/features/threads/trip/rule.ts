export type SiteId = "aws" | "gcp";

export const SITE_IDS: SiteId[] = ["aws", "gcp"];

export interface Site {
	engine: string;
	weights: string;
	convert?: Record<string, number>;
	speed: number;
	egress: number;
	bandwidth: number;
	slots: number;
}

export interface Rule {
	waitPrice: number;
	stateBytes: number;
	tokenBytes: number;
}

export const SITES: Record<SiteId, Site> = {
	aws: {
		engine: "llamacpp",
		weights: "bf16",
		speed: 550,
		egress: 0.135,
		bandwidth: 54,
		slots: 4,
	},
	gcp: {
		engine: "llamacpp",
		weights: "bf16",
		speed: 360,
		egress: 0.165,
		bandwidth: 76,
		slots: 4,
	},
};

export const RULE: Rule = {
	waitPrice: 0.0005,
	stateBytes: 300e6,
	tokenBytes: 33_000,
};

export const CHARS_PER_TOKEN = 4;
export const MIN_CHARS = 4000;
const BUCKET_BANDWIDTH = 70e6;
const DISK_BANDWIDTH = 1e9;

export type Action = "warm" | "home" | "peer" | "recompute";

export const ACTIONS: Action[] = ["warm", "home", "peer", "recompute"];

export interface Memory {
	warm: Partial<Record<SiteId, number>>;
	saved: Partial<Record<SiteId, number>>;
}

export interface Option {
	action: Action;
	chars: number;
	seconds: number;
	moving: number;
	egress: number;
	dollars: number;
	from?: SiteId;
}

export interface Estimate {
	best: Option;
	options: Partial<Record<Action, Option>>;
}

export function stateSize(chars: number, rule: Rule = RULE) {
	return rule.stateBytes + (rule.tokenBytes * chars) / CHARS_PER_TOKEN;
}

function restore(peer: Site, site: Site, bytes: number) {
	const seconds = bytes / (peer.bandwidth * 1e6) + bytes / DISK_BANDWIDTH;
	if (peer.engine === site.engine) return seconds;
	const speed = site.convert?.[peer.engine] ?? 0;
	if (speed <= 0 || peer.weights === "" || peer.weights !== site.weights) {
		return null;
	}
	return seconds + bytes / (speed * 1e6);
}

function savedAt(total: number, memory: Memory, site: SiteId) {
	if (total < MIN_CHARS) return 0;
	return memory.saved[site] ?? 0;
}

export function price(
	total: number,
	name: SiteId,
	memory: Memory,
	sites: Record<SiteId, Site> = SITES,
	rule: Rule = RULE,
): Estimate {
	const site = sites[name];
	const read = (chars: number) =>
		(total - chars) / CHARS_PER_TOKEN / site.speed;
	const seconds = read(0);
	const options: Partial<Record<Action, Option>> = {
		recompute: {
			action: "recompute",
			chars: 0,
			seconds,
			moving: 0,
			egress: 0,
			dollars: seconds * rule.waitPrice,
		},
	};
	let best = options.recompute as Option;

	const consider = (
		action: Action,
		chars: number,
		moving: number,
		egress: number,
		from?: SiteId,
	) => {
		if (chars <= 0) return;
		const total = moving + read(chars);
		const option: Option = {
			action,
			chars,
			seconds: total,
			moving,
			egress,
			dollars: total * rule.waitPrice + egress,
			from,
		};
		options[action] = option;
		if (option.dollars < best.dollars) best = option;
	};

	consider("warm", memory.warm[name] ?? 0, 0, 0);
	const home = savedAt(total, memory, name);
	const size = stateSize(home, rule);
	consider(
		"home",
		home,
		size / BUCKET_BANDWIDTH + size / DISK_BANDWIDTH,
		0,
		name,
	);
	for (const peerName of SITE_IDS) {
		const chars = savedAt(total, memory, peerName);
		if (peerName === name || chars <= home) continue;
		const bytes = stateSize(chars, rule);
		const moving = restore(sites[peerName], site, bytes);
		if (moving === null) continue;
		consider(
			"peer",
			chars,
			moving,
			(bytes / 1e9) * sites[peerName].egress,
			peerName,
		);
	}

	return { best, options };
}

export interface Quote extends Estimate {
	site: SiteId;
	wait: number;
	dollars: number;
}

export function quote(
	total: number,
	name: SiteId,
	memory: Memory,
	wait: number,
	sites: Record<SiteId, Site> = SITES,
	rule: Rule = RULE,
): Quote {
	const estimate = price(total, name, memory, sites, rule);
	return {
		...estimate,
		site: name,
		wait,
		dollars: estimate.best.dollars + wait * rule.waitPrice,
	};
}

export function choose(quotes: Quote[]) {
	return quotes.reduce((a, b) => (b.dollars < a.dollars ? b : a));
}

export function score(quotes: Quote[], rule: Rule = RULE) {
	const cheapest = Math.min(...quotes.map((q) => q.dollars));
	return quotes.map(
		(q) => (cheapest + rule.waitPrice) / (q.dollars + rule.waitPrice),
	);
}
