import { describe, expect, it } from "vitest";
import { homeFrom, peerFrom } from "./facts";
import { MIN_CHARS } from "./rule";
import { verdict } from "./say";
import { type Lines, prompts, STORY, TURNS, walk } from "./walk";

const trail = (lines: Lines[], speed: "amx" | "plain") =>
	walk(lines, speed).map((s) => `${s.chosen.site}:${s.chosen.best.action}`);

describe("the trip", () => {
	it("grows the prompt by every earlier ask and answer", () => {
		const tokens = prompts();
		expect(tokens[0]).toBe(TURNS[0].ask);
		expect(tokens[1]).toBe(TURNS[0].ask + TURNS[0].answer + TURNS[1].ask);
		expect(tokens.every((t, i) => i === 0 || t > tokens[i - 1])).toBe(true);
	});

	it("tells the default story with AMX", () => {
		expect(trail(STORY, "amx")).toEqual([
			"aws:recompute",
			"aws:warm",
			"gcp:recompute",
			"gcp:warm",
			"aws:home",
			"aws:warm",
			"gcp:home",
			"gcp:warm",
		]);
	});

	it("waits out the lines instead of moving at 40 tokens a second", () => {
		const sites = walk(STORY, "plain").map((s) => s.chosen.site);
		expect(new Set(sites)).toEqual(new Set(["aws"]));
	});

	it("moves memory across clouds only without AMX and behind a long line", () => {
		const lines = STORY.map((l, i) =>
			i === 6 ? { ...l, aws: 300 as const } : l,
		);
		expect(trail(lines, "amx")).not.toContain("gcp:peer");
		expect(trail(lines, "plain")[6]).toBe("gcp:peer");
	});

	it("never prices a fetch across clouds as the best way with AMX", () => {
		expect(peerFrom("aws")).toBeNull();
		expect(peerFrom("gcp")).toBeNull();
		expect(peerFrom("gcp", "plain")).not.toBeNull();
	});

	it("loads from a server's own bucket only past a few thousand tokens", () => {
		expect(homeFrom("aws")).toBeGreaterThan(homeFrom("gcp") ?? 0);
		expect((homeFrom("gcp") ?? 0) * 4).toBeGreaterThanOrEqual(MIN_CHARS);
	});

	it("says something for every step", () => {
		for (const speed of ["amx", "plain"] as const) {
			for (const step of walk(STORY, speed)) {
				const text = verdict(step, speed);
				expect(text.length).toBeGreaterThan(20);
				expect(text).not.toMatch(/undefined|NaN/);
			}
		}
	});
});
