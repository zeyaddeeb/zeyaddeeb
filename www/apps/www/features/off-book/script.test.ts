import type { ShowcaseItem } from "@zeyaddeeb/understudy";
import { describe, expect, it } from "vitest";
import { callLine, inkTrend, lineOf, nights, pageOf } from "./script";

const item: ShowcaseItem = {
	id: "5f0c4f6e-9d0b-4c43-9d8f-1d7cfe3a6a10",
	kind: "task",
	title: "Check why the build fails",
	context: [
		{ role: "system", content: "You work in a repository." },
		{ role: "user", content: "The build is red on main, can you look?" },
	],
	draft: {
		content: "Running the build first.",
		toolCalls: [{ name: "run", arguments: { command: "bun run build" } }],
	},
	final: {
		content: "Running the tests first.",
		toolCalls: [
			{ name: "run", arguments: { timeout_seconds: 120, command: "bun test" } },
		],
	},
	verdict: "edited",
	model: "base",
	decidedAt: "2026-12-16T20:00:00Z",
};

describe("script", () => {
	it("writes a tool call as one line with sorted arguments", () => {
		expect(callLine(item.final.toolCalls[0])).toBe(
			'run(command: "bun test", timeout_seconds: 120)',
		);
	});

	it("puts the calls after the spoken line", () => {
		expect(lineOf(item.draft)).toBe(
			'Running the build first.\n\nrun(command: "bun run build")',
		);
		expect(lineOf({ content: "  ", toolCalls: [] })).toBe("");
	});

	it("turns an item into a page with a direction, a cue and marks", () => {
		const page = pageOf(item);

		expect(page.direction).toBe("You work in a repository.");
		expect(page.speaker).toBe("Someone");
		expect(page.cue).toBe("The build is red on main, can you look?");
		expect(page.tally.cut).toBeGreaterThan(0);
		expect(page.tally.added).toBeGreaterThan(0);
		expect(
			page.runs
				.filter((r) => r.mark !== "cut")
				.map((r) => r.text)
				.join(""),
		).toBe(lineOf(item.final));
	});

	it("uses the author's name when the cue has one", () => {
		const named = pageOf({
			...item,
			kind: "chat",
			context: [{ role: "user", author: "Sam", content: "Which book?" }],
		});

		expect(named.speaker).toBe("Sam");
		expect(named.direction).toBeNull();
	});

	it("keeps the latest nights and counts each night's decisions", () => {
		const days = [
			{
				date: "2026-12-14",
				approved: 1,
				edited: 2,
				denied: 0,
				editDistance: 0.5,
			},
			{
				date: "2026-12-15",
				approved: 0,
				edited: 0,
				denied: 2,
				editDistance: null,
			},
			{
				date: "2026-12-16",
				approved: 3,
				edited: 1,
				denied: 1,
				editDistance: 0.2,
			},
		];

		expect(nights(days, 2).map((n) => [n.date, n.decided])).toEqual([
			["2026-12-15", 2],
			["2026-12-16", 5],
		]);
		expect(inkTrend(days)?.change).toBeCloseTo(-0.3);
		expect(inkTrend(days.slice(0, 2))).toBeNull();
	});
});
