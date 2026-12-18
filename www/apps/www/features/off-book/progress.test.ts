import type { Status } from "@zeyaddeeb/understudy";
import { expect, it } from "vitest";
import { type Page, pickQuiz, score } from "./script";

it("counts only appearances and includes rejections in the denominator", () => {
	const votes: NonNullable<Status["votes"]> = [
		{ date: "2026-12-01", options: ["base", "serving"], choice: "serving" },
		{ date: "2026-12-08", options: ["base", "candidate"], choice: "neither" },
		{
			date: "2026-12-15",
			options: ["candidate", "serving", "base"],
			choice: "candidate",
		},
	];
	expect(score(votes, "base")).toEqual({ total: 3, wins: 0 });
	expect(score(votes, "serving")).toEqual({ total: 2, wins: 1 });
	expect(score(votes, "candidate")).toEqual({ total: 2, wins: 1 });
});

function leaf(id: string, edited = true): Page {
	return {
		id,
		kind: "reply",
		title: id,
		direction: null,
		speaker: "Ana",
		cue: "Free?",
		thread: [],
		original: "Sure thing.",
		revision: edited ? "Sure." : "Sure thing.",
		runs: [],
		tally: { kept: 1, cut: 0, added: 0 },
		verdict: edited ? "edited" : "approved",
		model: "base",
		decidedAt: "2026-12-16T12:00:00Z",
	};
}

it("prefers an edited page other than the active sheet for the quiz", () => {
	const a = leaf("a");
	const b = leaf("b");
	expect(pickQuiz([a, b], "a")?.id).toBe("b");
	expect(pickQuiz([a], "a")?.id).toBe("a");
	expect(pickQuiz([leaf("c", false)], "c")).toBeUndefined();
});
