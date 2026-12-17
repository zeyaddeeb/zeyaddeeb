import { describe, expect, it } from "vitest";
import { isBlock, marks, tally, tokenize } from "./marks";

const rebuild = (runs: ReturnType<typeof marks>, keep: "cut" | "added") =>
	runs
		.filter((r) => r.mark === "kept" || r.mark === keep)
		.map((r) => r.text)
		.join("");

describe("marks", () => {
	it("splits words from punctuation and keeps spacing", () => {
		expect(tokenize("  Read it, then ship.\n").map((t) => t.text)).toEqual([
			"Read ",
			"it",
			", ",
			"then ",
			"ship",
			".",
		]);
	});

	it("marks nothing when the line is unchanged", () => {
		const runs = marks("Ship it on Monday.", "Ship it on Monday.");

		expect(runs).toEqual([
			{ mark: "kept", text: "Ship it on Monday.", words: 4 },
		]);
	});

	it("cuts before it adds, and both sides rebuild exactly", () => {
		const draft = "Ship it on Friday afternoon, it is fine.";
		const final = "Ship it on Monday, it is fine.";
		const runs = marks(draft, final);

		expect(runs.map((r) => [r.mark, r.text])).toEqual([
			["kept", "Ship it on "],
			["cut", "Friday afternoon"],
			["added", "Monday"],
			["kept", ", it is fine."],
		]);
		expect(rebuild(runs, "added")).toBe(final);
		expect(rebuild(runs, "cut").replace(/\s+/g, " ")).toBe(draft);
	});

	it("counts words, not punctuation", () => {
		const runs = marks("Yes, absolutely!", "No.");

		expect(tally(runs)).toEqual({ kept: 0, cut: 2, added: 1 });
	});

	it("handles an empty side", () => {
		expect(marks("", "Hello there")).toEqual([
			{ mark: "added", text: "Hello there", words: 2 },
		]);
		expect(marks("Hello there", "")).toEqual([
			{ mark: "cut", text: "Hello there", words: 2 },
		]);
	});

	it("falls back to cutting everything when the table would be too big", () => {
		const draft = Array.from({ length: 2000 }, (_, i) => `a${i}`).join(" ");
		const final = Array.from({ length: 2000 }, (_, i) => `b${i}`).join(" ");
		const counts = tally(marks(draft, final));

		expect(counts).toEqual({ kept: 0, cut: 2000, added: 2000 });
	});

	it("keeps the longest shared run inside a rewrite", () => {
		const runs = marks(
			"I think we should probably use Postgres here",
			"We should use Postgres",
		);

		expect(tally(runs).kept).toBe(3);
		expect(rebuild(runs, "added")).toBe("We should use Postgres");
	});

	it("folds stray shared words into a rewrite instead of keeping them", () => {
		const draft =
			"Honestly it depends on a lot of things and you should weigh them carefully before you pick one for the team";
		const final = "Svelte if it is small and fast";
		const runs = marks(draft, final);

		expect(runs.map((r) => r.mark)).toEqual(["cut", "added"]);
		expect(runs[1].text).toBe(final);
	});

	it("treats a cut over several lines as a block", () => {
		const runs = marks("Intro\n\n## Heading\n\nBody text\n\nEnd", "End");

		expect(runs[0].mark).toBe("cut");
		expect(isBlock(runs[0])).toBe(true);
		expect(isBlock({ mark: "cut", text: "one line", words: 2 })).toBe(false);
	});
});
