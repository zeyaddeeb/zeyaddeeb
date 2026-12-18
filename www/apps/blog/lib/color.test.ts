import { describe, expect, it } from "vitest";
import { toHex, toHsl } from "./color";

describe("toHsl and toHex", () => {
	it("gives every sampled color back unchanged", () => {
		const levels = Array.from({ length: 52 }, (_, i) => i * 5);

		for (const r of levels)
			for (const g of levels)
				for (const b of levels) {
					const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
					const hsl = toHsl(hex);

					if (!hsl || toHex(hsl) !== hex) expect(hsl && toHex(hsl)).toBe(hex);
				}
	});

	it("reads short and upper-case hex", () => {
		expect(toHsl("#f00")).toEqual({ h: 0, s: 100, l: 50 });
		expect(toHex(toHsl("#8B4513") ?? { h: 0, s: 0, l: 0 })).toBe("#8b4513");
	});

	it("refuses anything that is not a hex color", () => {
		for (const text of ["", "red", "8b4513", "#12", "#12345", "#ggg"])
			expect(toHsl(text)).toBeNull();
	});

	it("treats a full turn of hue as red", () => {
		expect(toHex({ h: 360, s: 100, l: 50 })).toBe("#ff0000");
		expect(toHex({ h: 120, s: 100, l: 0 })).toBe("#000000");
		expect(toHex({ h: 120, s: 100, l: 100 })).toBe("#ffffff");
	});
});
