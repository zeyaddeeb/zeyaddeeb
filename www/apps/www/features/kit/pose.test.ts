import { describe, expect, it } from "vitest";
import {
	curve,
	type Line,
	leaving,
	line,
	type Pose,
	plane,
	progress,
	rescale,
	straight,
	swing,
} from "./pose";

const pose = (over: Partial<Pose> = {}): Pose => ({
	x: 0,
	y: 0,
	w: 10,
	h: 10,
	...over,
});

const text: Line = { left: 0, top: 0, w: 200, h: 50, size: 48 };

const numbers = ({ transform }: Keyframe) =>
	(String(transform).match(/-?[\d.]+/g) ?? []).map(Number);

const places = (frames: Keyframe[]) =>
	frames.map((frame) => numbers(frame).slice(0, 2).map(Math.round));

const REST = [0, 0, 1, 1];

describe("straight", () => {
	it("goes directly from the old place and size to rest", () => {
		const frames = straight(pose({ x: 200, y: 300, w: 20 }), pose());

		expect(frames.map(numbers)).toEqual([[200, 300, 2, 1], REST]);
	});
});

describe("plane", () => {
	const right = pose({ x: 750, y: 450, w: 500, h: 900 });
	const stage = pose({ x: 500, y: 600, w: 1000, h: 600 });

	it("widens before it changes height", () => {
		expect(plane(right, stage).map(numbers)).toEqual([
			[250, -150, 0.5, 1.5],
			[0, -150, 1, 1.5],
			REST,
		]);
	});

	it("does not bend when only its height changes", () => {
		expect(plane({ ...stage, y: 700, h: 100 }, stage)).toHaveLength(2);
	});
});

describe("swing", () => {
	it("curves from the old place to rest", () => {
		const frames = swing(pose({ x: 200, y: 300 }), pose());
		const bulge = places(frames).map(([x = 0, y = 0]) => x / 2 - y / 3);

		expect(places(frames)[0]).toEqual([200, 300]);
		expect(numbers(frames.at(-1) ?? {})).toEqual(REST);
		expect(Math.max(...bulge)).toBeGreaterThan(30);
		expect(Math.min(...bulge)).toBeGreaterThanOrEqual(-1);
	});
});

describe("line", () => {
	it("takes a title across, then up", () => {
		expect(places(line({ ...text, left: 300, top: 400 }, text))).toEqual([
			[300, 400],
			[0, 400],
			[0, 0],
		]);
	});

	it("keeps a nearly vertical move straight", () => {
		expect(line({ ...text, left: 15, top: 400 }, text)).toHaveLength(2);
	});
});

describe("curve", () => {
	it("holds its ends and only climbs", () => {
		const ease = curve(0.7, 0, 0.2, 1);
		const values = Array.from({ length: 21 }, (_, i) => ease(i / 20));

		expect(values[0]).toBeCloseTo(0, 4);
		expect(values.at(-1)).toBeCloseTo(1, 4);
		expect(values.every((v, i) => i === 0 || v >= (values[i - 1] ?? 0))).toBe(
			true,
		);
	});
});

describe("leaving", () => {
	const edge = { from: 740, to: 340, leg: "whole" } as const;

	it("finds when a line rises past the slab's top edge", () => {
		const at = leaving(edge, { from: 800, to: 320, leg: "whole" });

		expect(progress(at ?? 0)).toBeCloseTo(0.75, 3);
	});

	it("waits for the second leg when both of them bend", () => {
		const at = leaving(
			{ ...edge, leg: "second" },
			{ from: 800, to: 320, leg: "second" },
		);

		expect(at).toBeGreaterThan(0.5);
		expect(progress(at ?? 0, "second")).toBeCloseTo(0.75, 3);
	});

	it("says nothing when the line never leaves", () => {
		expect(leaving(edge, { from: 800, to: 400, leg: "whole" })).toBe(null);
		expect(leaving(edge, { from: 100, to: 50, leg: "whole" })).toBe(null);
	});
});

describe("rescale", () => {
	it("matches widths when the lines break alike", () => {
		expect(rescale({ ...text, w: 100, h: 25 }, text).scale).toBe(0.5);
	});

	it("falls back to the type size when they wrap differently", () => {
		expect(
			rescale({ ...text, w: 120, h: 100, size: 36 }, text).scale,
		).toBeCloseTo(0.75);
	});
});
