import { describe, expect, it } from "vitest";
import { KEYS } from "./keys";
import {
	counted,
	EMPTY_TALLY,
	nextSheet,
	odds,
	SHEET_DIGITS,
	seeded,
	strike,
} from "./monkey";

describe("the monkey", () => {
	it("strikes all seven keys about equally", () => {
		const random = seeded(7);
		const seen = new Map<string, number>();
		for (let i = 0; i < 70_000; i += 1) {
			const d = strike(random);
			seen.set(d, (seen.get(d) ?? 0) + 1);
		}
		expect([...seen.keys()].sort()).toEqual(KEYS.map((k) => k.digit).sort());
		for (const n of seen.values())
			expect(Math.abs(n - 10_000)).toBeLessThan(500);
	});

	it("keeps a sheet only while a missing line could still save it", () => {
		expect(nextSheet("stuck", 20)).toBe(false);
		expect(nextSheet("stuck", SHEET_DIGITS)).toBe(true);
		expect(nextSheet("satisfactory", 9)).toBe(true);
		expect(nextSheet("silent", 9)).toBe(true);
		expect(nextSheet("clash", 18)).toBe(true);
	});

	it("tallies hits and keeps the best row", () => {
		const a = counted(EMPTY_TALLY, "satisfactory", 4);
		const b = counted(a, "clash", null);
		const c = counted(b, "satisfactory", 2);
		expect(c).toMatchObject({ numbers: 3, machines: 2, listed: 2, best: 2 });
	});

	it("puts Turing’s 47 digits at about 10^39.7 tries", () => {
		expect(odds(47)).toBeCloseTo(39.72, 2);
	});
});
