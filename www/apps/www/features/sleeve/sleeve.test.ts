import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Deck, initial, showsSky } from "./deck";
import { blank, engrave, ring } from "./first";
import {
	bandAt,
	columnsFor,
	lean,
	paint,
	perTurn,
	pulled,
	shades,
	slide,
	unshade,
	verdict,
} from "./fold";
import { bands, FACTS, LENGTH, RATE, TAU, TICKS_BEFORE } from "./groove-data";
import { say } from "./say";
import { BACKWARD } from "./sky-data";
import { solve, solveAt } from "./solver";
import { jump, median, type Stop, spread, steady, wobble } from "./stops";

const stops: Stop[] = JSON.parse(
	readFileSync(
		join(import.meta.dirname, "../../public/no-sleeve/stops.json"),
		"utf8",
	),
);

const random = (seed: number) => {
	let state = seed;

	return () => {
		state = (state * 1103515245 + 12345) % 2 ** 31;

		return state / 2 ** 31 - 0.5;
	};
};

function drawing(fold: number, length: number, seed = 7) {
	const noise = random(seed);
	const shape = Float32Array.from({ length: 24 }, () => noise() * 2);

	return Float32Array.from({ length }, (_, i) => {
		const part = (i % fold) / fold;

		return part < 0.05
			? 2
			: shape[Math.floor(part * 24)] * (1 + 0.2 * Math.sin(i / (fold * 60))) +
					0.1 * noise();
	});
}

const picture = bands[1];

describe("fold", () => {
	it("stands a picture up only at its own row length", () => {
		expect(verdict(picture.fold, picture)).toBe("upright");
		expect(verdict(picture.fold * 2, picture)).toBe("twice");
		expect(verdict(picture.fold / 2, picture)).toBe("half");
		expect(verdict(picture.fold * 1.001, picture)).toBe("near");
		expect(verdict(picture.fold * 1.01, picture)).toBe("leaning");
		expect(verdict(picture.fold * 1.2, picture)).toBe("noise");
	});

	it("reports the lean in rows across one picture", () => {
		expect(lean(picture.fold * 1.001, picture).turns).toBeCloseTo(0.54, 2);
		expect(lean(picture.fold * 0.999, picture).turns).toBeCloseTo(-0.54, 2);
	});

	it("gives every picture its own row length, so one setting is not enough", () => {
		const folds = bands.filter((b) => b.kind === "picture").map((b) => b.fold);

		expect(new Set(folds).size).toBe(folds.length);
		expect(Math.max(...folds) / Math.min(...folds) - 1).toBeLessThan(0.001);
	});

	it("straightens the column that was dragged", () => {
		const columns = 1000;
		const next = pulled(400, 900, columns, 0.1);

		expect((next - 400) * (900 - columns / 2)).toBeCloseTo(-0.1 * 400, 6);
		expect(pulled(400, columns / 2, columns, 0.1)).toBeCloseTo(399, 6);
	});

	it("moves between pictures by whole rows so the view never tears", () => {
		expect(slide(1000, 9130, 400, 0)).toBe(1000);
		expect(slide(1000, 9130, 400, 1)).toBeCloseTo(9130, 6);

		const half = slide(1000, 9130, 400, 0.5) - 1000;
		const phase = half % 400;

		expect(Math.min(phase, 400 - phase)).toBeLessThan(80);
	});

	it("paints equal rows as level stripes and swaps light for dark", () => {
		const samples = drawing(100, 100 * 60);
		const table = shades([0, 0, 0], [255, 255, 255]);
		const view = { fold: 100, anchor: 3000, columns: 20, rows: 50 };
		const light = new Uint32Array(1000);
		const dark = new Uint32Array(1000);

		paint(samples, view, { low: -2, high: 2 }, 0, table, light);
		paint(samples, view, { low: -2, high: 2 }, 1, table, dark);

		const row = Array.from(light.subarray(0, 20), (v) => v & 255);

		expect(Math.max(...row) - Math.min(...row)).toBeLessThan(30);
		expect((light[333] & 255) + (dark[333] & 255)).toBeGreaterThan(252);
		expect((light[333] & 255) + (dark[333] & 255)).toBeLessThan(258);
	});

	it("starts the middle row on the anchor for odd and even widths", () => {
		const ramp = Float32Array.from({ length: 4000 }, (_, i) => i % 100);
		const table = shades([0, 0, 0], [255, 255, 255]);

		for (const columns of [20, 21]) {
			const out = new Uint32Array(columns * 50);

			paint(
				ramp,
				{ fold: 100, anchor: 2000, columns, rows: 50 },
				{ low: 0, high: 100 },
				0,
				table,
				out,
			);

			expect(out[Math.floor(columns / 2)] & 255).toBe(0);
		}
	});

	it("flattens the sag the tape put on a level tone", () => {
		const step = Float32Array.from({ length: 2000 }, (_, i) =>
			i < 100 ? 0 : Math.exp(-(i - 100) / (TAU * RATE)),
		);
		const flat = unshade(step);

		expect(flat[200]).toBeGreaterThan(0.85);
		expect(Math.abs(flat[300] - flat[110])).toBeLessThan(0.25);
	});

	it("counts rows against a turn of the disc", () => {
		expect(perTurn(picture.fold)).toBeCloseTo(432.35, 1);
		expect(columnsFor(1000, 400)).toBe(1092);
	});
});

describe("solver", () => {
	it.each([173, 399.6, 611])("finds a row of %s samples unaided", (fold) => {
		const found = solve(drawing(fold, 2 ** 16)) ?? 0;
		const times = Math.round(found / fold);

		expect(times).toBeGreaterThan(0);
		expect(Math.abs(found / times / fold - 1)).toBeLessThan(0.0005);
	});
});

describe("groove data", () => {
	it("covers the groove with bands in order", () => {
		bands.forEach((band, i) => {
			expect(band.start).toBeLessThan(band.end);
			expect(band.low).toBeLessThan(band.high);

			if (i) expect(band.start).toBeGreaterThanOrEqual(bands[i - 1].end);
		});

		expect(bands.at(-1)?.end).toBe(LENGTH);
		expect(bandAt(bands, picture.start + 1)).toBe(1);
		expect(bandAt(bands, LENGTH + 1)).toBe(bands.length - 1);
	});
});

describe("stops", () => {
	it("has the number the notes quote", () => {
		expect(stops).toHaveLength(FACTS.stops);
		expect(spread(stops.map((s) => s.wait))).toBeCloseTo(FACTS.waitSpread, 2);
		expect(Math.min(...stops.map((s) => s.wait))).toBeCloseTo(FACTS.waitMin, 2);
		expect(Math.max(...stops.map((s) => s.wait))).toBeCloseTo(FACTS.waitMax, 2);
	});

	it("moves one side and leaves the other alone", () => {
		const clear = stops.filter(steady);
		const others = clear.map((s) => {
			const before = s.other
				.slice(0, TICKS_BEFORE + 1)
				.filter((v) => v !== null);
			const after = s.other.slice(TICKS_BEFORE + 1).filter((v) => v !== null);

			return Math.abs(median(after) - median(before)) / 1000;
		});

		expect(clear.length).toBe(FACTS.compared);
		expect(median(others)).toBeLessThan(0.05);
		expect(median(clear.map((s) => Math.abs(jump(s))))).toBeGreaterThan(3);
	});

	it("wobbles the same way after every stop", () => {
		const peaks = stops.map((s) =>
			median(
				wobble(s)
					.filter(({ ms }) => ms > 80 && ms < 110)
					.map(({ off }) => off),
			),
		);
		const late = stops.map((s) =>
			median(
				wobble(s)
					.filter(({ ms }) => ms > 450)
					.map(({ off }) => Math.abs(off)),
			),
		);

		expect(peaks.filter((v) => v > 0.08).length).toBeGreaterThan(140);
		expect(median(late)).toBeLessThan(0.03);
	});
});

describe("first picture", () => {
	const lit = (across: number) => (across < 0.5 ? 1 : 0);
	const seen = (clean: Float32Array, row: number, sample: number) => {
		const { anchor, fold, low, high } = picture;
		const value = clean[Math.round(anchor + row * fold + sample)];

		return 1 - (value - low) / (high - low);
	};

	it("writes a picture that reads back through the tape’s own shading", () => {
		const groove = blank();
		const { from, raw } = engrave(groove, lit);

		groove.raw.set(raw, from);

		const clean = unshade(groove.raw);

		expect(seen(clean, -150, 180)).toBeGreaterThan(0.9);
		expect(seen(clean, 150, 180)).toBeLessThan(0.1);
	});

	it("leaves the groove on both sides of it untouched", () => {
		const groove = blank();
		const { from, raw } = engrave(groove, lit);

		expect(raw[0]).toBeCloseTo(groove.raw[from], 4);
		expect(raw.at(-1)).toBeCloseTo(groove.raw[from + raw.length - 1], 4);
	});

	it("draws a ring that is the same in a mirror", () => {
		for (const [x, y] of [
			[0.2, 0.5],
			[0.31, 0.22],
			[0.45, 0.06],
		])
			expect(ring(x, y)).toBeCloseTo(ring(1 - x, y), 9);

		expect(ring(0.5 - 152 / 514, 0.5)).toBe(0);
		expect(ring(0.5, 0.5)).toBe(1);
	});

	it("unfolds without the record’s own sound", () => {
		const { raw } = blank();
		const found = solveAt(raw, picture.anchor) ?? 0;

		expect(Math.abs(found / picture.fold - 1)).toBeLessThan(0.0002);
	});
});

describe("picture 2", () => {
	it("fits the real sky only when it is mirrored", () => {
		const { galaxy, pulsars } = BACKWARD;

		expect(galaxy.mirrored).toBeGreaterThan(2 * galaxy.straight);
		expect(pulsars.mirrored / pulsars.straight).toBeCloseTo(2, 1);
		expect(pulsars.beamOff).toBeLessThan(1);
	});
});

describe("looking up", () => {
	const straight = { ...initial, verdict: "upright" as const, inverted: true };

	it("shows the sky only beside a galaxy that stands up", () => {
		expect(showsSky({ ...straight, band: 2 })).toBe(true);
		expect(showsSky({ ...straight, band: 1 })).toBe(false);
		expect(showsSky({ ...straight, band: 1, first: "sky" })).toBe(true);
		expect(showsSky({ ...straight, band: 2, verdict: "near" })).toBe(false);
	});

	it("is fooled by picture 2 until the pictures are turned round", () => {
		const deck = new Deck();

		deck.snapshot = { ...straight, band: 2, mirrored: true };
		deck.setLooking(true);
		expect(deck.snapshot.misled).toBe(true);
		expect(say({ ...deck.snapshot, band: 3 })).toContain("flipped");

		deck.setMirrored(false);
		expect(deck.snapshot.misled).toBe(false);
	});

	it("is not fooled by a first picture that was put in the right way", () => {
		const deck = new Deck();

		deck.snapshot = { ...straight, band: 1, first: "sky", mirrored: false };
		deck.setLooking(true);
		expect(deck.snapshot.misled).toBe(false);
		expect(say(deck.snapshot)).toContain("matches the sky");
	});
});
