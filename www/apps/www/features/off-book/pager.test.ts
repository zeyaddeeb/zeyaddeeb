import type { PublicView, ShowcaseItem } from "@zeyaddeeb/understudy";
import { describe, expect, it } from "vitest";
import { cueNumber, shelfOf } from "./load";
import { pageSlice, pagesOf } from "./paging";

const item = (n: number): ShowcaseItem => ({
	id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
	kind: "chat",
	title: `Item ${n}`,
	context: [{ role: "user", content: "Which book?" }],
	draft: { content: "Clean Code.", toolCalls: [] },
	final: { content: "Ousterhout.", toolCalls: [] },
	verdict: "edited",
	model: "base",
	decidedAt: `2026-12-${String(n).padStart(2, "0")}T12:00:00Z`,
});

const view = (page: number, numbers: number[], total: number): PublicView => ({
	status: null,
	showcase: {
		items: numbers.map(item),
		page,
		pages: Math.ceil(total / 6),
		total,
	},
});

describe("pages", () => {
	it("counts at least one page", () => {
		expect(pagesOf(0, 14)).toBe(1);
		expect(pagesOf(14, 14)).toBe(1);
		expect(pagesOf(15, 14)).toBe(2);
	});

	it("takes the newest slice first and leaves the oldest page short", () => {
		const days = Array.from({ length: 17 }, (_, i) => i + 1);

		expect(pageSlice(days, 1, 14)).toEqual(days.slice(3));
		expect(pageSlice(days, 2, 14)).toEqual([1, 2, 3]);
		expect(pageSlice(days, 3, 14)).toEqual([]);
	});

	it("lays a page of the book out oldest first and numbers cues by time", () => {
		const newest = shelfOf(view(1, [8, 7, 6, 5, 4, 3], 8));

		expect(newest.leaves.map((l) => l.title)).toEqual([
			"Item 3",
			"Item 4",
			"Item 5",
			"Item 6",
			"Item 7",
			"Item 8",
		]);
		expect(newest.leaves.map((_, i) => cueNumber(newest, i))).toEqual([
			3, 4, 5, 6, 7, 8,
		]);

		const oldest = shelfOf(view(2, [2, 1], 8));

		expect(oldest.leaves.map((_, i) => cueNumber(oldest, i))).toEqual([1, 2]);
	});
});
