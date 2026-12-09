import { describe, expect, it } from "vitest";
import { bandOf, bands, positionOf, rowAt } from "./scale";

const LENGTHS = [
	{ length: 8, satisfactory: "0", rows: "0" },
	{ length: 9, satisfactory: "2", rows: "2" },
	{ length: 10, satisfactory: "2", rows: "4" },
	{ length: 11, satisfactory: "0", rows: "4" },
	{ length: 18, satisfactory: "40", rows: "44" },
	{ length: 19, satisfactory: "60", rows: "104" },
];

describe("dial scale", () => {
	it("spans rows 1 to the total", () => {
		expect(rowAt(0, 2_082_435_794)).toBe(1);
		expect(rowAt(1, 2_082_435_794)).toBe(2_082_435_794);
		expect(rowAt(-3, 100)).toBe(1);
		expect(rowAt(7, 100)).toBe(100);
	});

	it("round trips a row through its position", () => {
		const total = 2_082_435_794;
		for (const row of [1, 5, 1_000, 1_989_134_199, total]) {
			const back = rowAt(positionOf(row, total), total);
			expect(Math.abs(back - row) / row).toBeLessThan(1e-9);
		}
	});

	it("keeps only lengths with rows, up to the limit", () => {
		const all = bands(LENGTHS, 18);
		expect(all.map((b) => b.length)).toEqual([9, 10, 18]);
		expect(all[2]).toEqual({ length: 18, first: 5, last: 44 });
		expect(bandOf(4, all)?.length).toBe(10);
		expect(bandOf(45, all)).toBeNull();
	});
});
