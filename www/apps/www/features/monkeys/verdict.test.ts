import { describe, expect, it } from "vitest";
import { CENSUS } from "./census-data";
import { grouped } from "./keys";
import type { Judged } from "./protocol";
import { BLANK_READING, type Reading } from "./reading";
import { say } from "./verdict";

const line = (state: number, read: number) => ({
	state,
	read,
	print: 1,
	step: "R" as const,
	next: 1,
	digits: "",
	figure: true,
});

const complete = (digits: string, lines = [line(1, 0)]): Reading => ({
	...BLANK_READING,
	digits,
	lines,
	complete: true,
	machine: true,
	allowed: "3",
});

describe("verdict wording", () => {
	it("starts by asking for D", () => {
		expect(say(BLANK_READING, null).detail).toMatch(/^D starts/);
	});

	it("names the clashing lines", () => {
		const r = {
			...complete("3133431731335317", [line(1, 0), line(1, 0)]),
			machine: false,
			clash: [0, 1] as [number, number],
		};
		expect(say(r, null)).toMatchObject({ tone: "no", head: "Not a machine" });
		expect(say(r, null).detail).toContain("q1 does reading blank");
	});

	it("places Turing’s machine on its row", () => {
		const judged: Judged = {
			verdict: "satisfactory",
			proof: { kind: "shift", start: 53, period: 4, side: "R", width: 0 },
			figures: "0101",
			prefix: null,
			block: "01",
			below: String(Number(CENSUS.turing.row) - 1),
		};
		const said = say(complete(CENSUS.turing.dn), judged);
		expect(said.tone).toBe("yes");
		expect(said.detail).toContain(`Row ${grouped(CENSUS.turing.row)}`);
	});

	it("places long numbers in their block", () => {
		const judged: Judged = {
			verdict: "satisfactory",
			proof: { kind: "cycle", start: 3, period: 2 },
			figures: "1",
			prefix: null,
			block: "1",
			below: null,
		};
		const said = say(complete("3".repeat(50)), judged);
		expect(said.detail).toMatch(/^On the list in rows /);
	});

	it("explains a halt", () => {
		const judged: Judged = {
			verdict: "stuck",
			proof: { kind: "stuck", time: 1, state: 2, read: 0 },
			figures: "0",
			prefix: null,
			block: null,
			below: null,
		};
		expect(say(complete("3133253117"), judged).detail).toBe(
			"It halts at step 1: no line for q2 reading blank.",
		);
	});
});
