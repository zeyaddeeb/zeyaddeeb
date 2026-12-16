import { describe, expect, it } from "vitest";
import {
	amps,
	BODIES,
	bits,
	block,
	CANDLE,
	change,
	eigenvalues,
	history,
	look,
	norm,
	product,
	SIZE,
	TICKS,
	tick,
} from "./universe";

const state = history();
const index = (part: string) => BODIES.findIndex((b) => b.part === part);
const PENDULUM = index("pendulum");
const TOP = index("top");
const STONE = index("stone");

describe("the frozen universe", () => {
	it("is one normalized state of 27,648 amplitudes", () => {
		expect(SIZE).toBe(27_648);
		expect(norm(state)).toBeCloseTo(1, 12);
	});

	it("is unchanged by one tick of every object's own law", () => {
		expect(change(tick(state), state)).toBeLessThan(1e-14);
	});

	it("is unchanged after a whole history of ticks", () => {
		let s = state;
		for (let i = 0; i < TICKS; i++) s = tick(s);
		expect(change(s, state)).toBeLessThan(1e-12);
	});

	it("differs from an ordinary moment, which one tick carries to the next", () => {
		const now = product((b) => b.at(0));
		const next = product((b) => b.at(1));
		expect(change(tick(now), now)).toBeGreaterThan(0.5);
		expect(change(tick(now), next)).toBeLessThan(1e-12);
	});
});

describe("looking with a clock", () => {
	it("sees all 96 moments superposed without a clock", () => {
		const v = look(state, null, 0);
		expect(v.moments).toBeCloseTo(96, 6);
		expect(v.mixed).toBeCloseTo(1, 9);
	});

	it("learns nothing from the stone", () => {
		const v = look(state, STONE, 0);
		expect(v.moments).toBeCloseTo(96, 6);
		expect(v.mixed).toBeCloseTo(1, 9);
	});

	it("finds exactly one moment with the candle", () => {
		for (const r of [0, 37, 95]) {
			const v = look(state, CANDLE, r);
			expect(v.moments).toBeCloseTo(1, 9);
			expect(v.marginals[CANDLE][r]).toBeCloseTo(1, 12);
		}
	});

	it("splits mid-swing into either of two directions, each two swings superposed", () => {
		const readings = BODIES[PENDULUM].readings;
		const middles = readings.filter((r) => r.length === 2);
		expect(middles).toHaveLength(23);
		for (const reading of middles) {
			const v = look(state, PENDULUM, readings.indexOf(reading));
			expect(v.moments).toBeCloseTo(4, 9);
			expect(v.mixed).toBeCloseTo(2, 9);
			expect(v.branches).toHaveLength(2);
		}
	});

	it("leaves two swings superposed at the end of a swing", () => {
		const readings = BODIES[PENDULUM].readings;
		const ends = readings.filter((r) => r.length === 1);
		expect(ends).toHaveLength(2);
		for (const reading of ends) {
			const v = look(state, PENDULUM, readings.indexOf(reading));
			expect(v.moments).toBeCloseTo(2, 9);
			expect(v.mixed).toBeCloseTo(1, 9);
		}
	});

	it("smears each face of the top over one superposition of many moments", () => {
		for (let m = 0; m < 6; m++) {
			const v = look(state, TOP, m);
			const candle = v.marginals[CANDLE];
			const peak = candle.indexOf(Math.max(...candle));
			expect(v.mixed).toBeCloseTo(1, 9);
			expect(v.moments).toBeGreaterThan(10);
			expect(v.moments).toBeLessThan(40);
			expect(peak).toBe(16 * m);
		}
	});

	it("keeps the either-or branches apart: every reading's block is diagonal", () => {
		for (const [j, body] of BODIES.entries())
			for (const reading of body.readings) {
				const rho = block(state, j, reading);
				const n = reading.length;
				for (let a = 0; a < n; a++)
					for (let b = 0; b < n; b++)
						if (a !== b)
							expect(
								Math.hypot(rho.re[a * n + b], rho.im[a * n + b]),
							).toBeLessThan(1e-12);
			}
	});

	it("leaves exactly one moment once a moment is chosen", () => {
		const v = look(state, TOP, 2, 32);
		expect(v.moments).toBeCloseTo(1, 9);
		expect(v.marginals[CANDLE][32]).toBeCloseTo(1, 12);
	});
});

describe("bits of time", () => {
	it("solves a known Hermitian matrix", () => {
		const m = amps(4);
		m.re.set([2, 0, 0, 2]);
		m.im.set([0, 1, -1, 0]);
		const values = [...eigenvalues(m, 2)];
		expect(values[0]).toBeCloseTo(1, 12);
		expect(values[1]).toBeCloseTo(3, 12);
	});

	it("gives the candle every bit it holds", () => {
		const b = bits(state, CANDLE);
		expect(b.held).toBeCloseTo(Math.log2(96), 9);
		expect(b.shown).toBeCloseTo(Math.log2(96), 9);
	});

	it("loses the pendulum's direction to its reading", () => {
		const b = bits(state, PENDULUM);
		expect(b.held).toBeCloseTo(Math.log2(48), 9);
		expect(b.shown).toBeCloseTo(Math.log2(48) - 46 / 48, 9);
	});

	it("caps the top at its six levels", () => {
		const b = bits(state, TOP);
		expect(b.held).toBeCloseTo(Math.log2(6), 9);
		expect(b.shown).toBeCloseTo(Math.log2(6), 9);
	});

	it("gives the stone nothing", () => {
		const b = bits(state, STONE);
		expect(b.held).toBeCloseTo(0, 12);
		expect(b.shown).toBeCloseTo(0, 12);
	});
});
