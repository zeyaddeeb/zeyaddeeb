import { describe, expect, it } from "vitest";
import { matchOption } from "./listbox-match";

const labels = ["Plain text", "JavaScript", "TypeScript", "Terraform", "JSON"];

describe("matchOption", () => {
	it("finds the next option that starts with the letter", () => {
		expect(matchOption(labels, "t", 0)).toBe(2);
	});

	it("steps through matches when one letter repeats, then wraps", () => {
		expect(matchOption(labels, "t", 2)).toBe(3);
		expect(matchOption(labels, "tt", 3)).toBe(2);
	});

	it("keeps the current option while a longer word still fits it", () => {
		expect(matchOption(labels, "ty", 2)).toBe(2);
		expect(matchOption(labels, "te", 2)).toBe(3);
		expect(matchOption(labels, "JS", 1)).toBe(4);
	});

	it("returns -1 when nothing fits", () => {
		expect(matchOption(labels, "x", 0)).toBe(-1);
		expect(matchOption(labels, "", 0)).toBe(-1);
		expect(matchOption([], "a", 0)).toBe(-1);
	});
});
