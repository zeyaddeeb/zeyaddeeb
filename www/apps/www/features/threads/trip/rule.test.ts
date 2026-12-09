import { describe, expect, it } from "vitest";
import {
	choose,
	type Memory,
	price,
	quote,
	RULE,
	type Rule,
	type Site,
	type SiteId,
	score,
} from "./rule";

const base: Record<SiteId, Site> = {
	aws: {
		engine: "",
		weights: "",
		speed: 60,
		egress: 0.135,
		bandwidth: 54,
		slots: 0,
	},
	gcp: {
		engine: "",
		weights: "",
		speed: 40,
		egress: 0.165,
		bandwidth: 76,
		slots: 0,
	},
};

const first = 14 + 32_017;
const next = first + 23 + 21;
const empty: Memory = { warm: {}, saved: {} };
const sentToGcp: Memory = { warm: {}, saved: { gcp: first } };

const at = (waitPrice: number): Rule => ({ ...RULE, waitPrice });

const both = (
	total: number,
	memory: Memory,
	sites = base,
	rule = RULE,
	waits: Partial<Record<SiteId, number>> = {},
) => [
	quote(total, "aws", memory, waits.aws ?? 0, sites, rule),
	quote(total, "gcp", memory, waits.gcp ?? 0, sites, rule),
];

describe("cost rule", () => {
	it("sends a cold request to the faster site", () => {
		expect(choose(both(12_000, empty)).site).toBe("aws");
	});

	it("keeps a chat where it is warm", () => {
		const memory: Memory = { warm: { gcp: first }, saved: { gcp: first } };
		const quotes = both(next, memory);
		expect(choose(quotes).site).toBe("gcp");
		expect(quotes[1].best.action).toBe("warm");
		expect(score(quotes)[1]).toBe(1);
	});

	it("restores a displaced chat from its own bucket", () => {
		const quotes = both(next, sentToGcp);
		expect(quotes[1].best.action).toBe("home");
		expect(choose(quotes).site).toBe("gcp");
	});

	it("fetches from the other cloud only when the seconds are worth the egress", () => {
		expect(price(next, "aws", sentToGcp, base, at(0.0001)).best.action).toBe(
			"recompute",
		);
		expect(price(next, "aws", sentToGcp, base, at(0.005)).best.action).toBe(
			"peer",
		);
	});

	it("needs a fast enough link to fetch", () => {
		const slow = { ...base, gcp: { ...base.gcp, bandwidth: 1 } };
		expect(price(next, "aws", sentToGcp, slow, at(0.005)).best.action).toBe(
			"recompute",
		);
		const fast = { ...base, gcp: { ...base.gcp, bandwidth: 76 } };
		expect(price(next, "aws", sentToGcp, fast, at(0.005)).best.action).toBe(
			"peer",
		);
	});

	it.each([
		["same engine", "llamacpp", "bf16", undefined, "peer"],
		[
			"other engine without conversion",
			"sglang",
			"bf16",
			undefined,
			"recompute",
		],
		["other engine with conversion", "sglang", "bf16", { sglang: 100 }, "peer"],
		["other weights", "sglang", "q4_k_m", { sglang: 100 }, "recompute"],
		["slow conversion", "sglang", "bf16", { sglang: 0.5 }, "recompute"],
	] as const)("across engines: %s", (_, engine, weights, convert, want) => {
		const sites: Record<SiteId, Site> = {
			aws: { ...base.aws, engine: "llamacpp", weights: "bf16", convert },
			gcp: { ...base.gcp, engine, weights },
		};
		expect(price(next, "aws", sentToGcp, sites, at(0.005)).best.action).toBe(
			want,
		);
	});

	it("loses a chat to the other site while it is busy", () => {
		const memory: Memory = { warm: { gcp: first }, saved: { gcp: first } };
		const rule = at(0.005);
		expect(choose(both(next, memory, base, rule, { gcp: 270 })).site).toBe(
			"aws",
		);
		expect(choose(both(next, memory, base, rule)).site).toBe("gcp");
	});

	it("does not track chats under the minimum size", () => {
		const memory: Memory = { warm: {}, saved: { gcp: 3000 } };
		expect(price(3500, "gcp", memory).options.home).toBeUndefined();
	});
});
