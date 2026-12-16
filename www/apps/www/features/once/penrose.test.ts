import { describe, expect, it } from "vitest";
import {
	bobMass,
	choose,
	cylinderEnergy,
	G,
	HBAR,
	integrate,
	pairEnergy,
	reduction,
	sphereEnergy,
} from "./penrose";
import { history, look } from "./universe";

const lens = (r: number, u: number) =>
	u >= 2 * r ? 0 : (Math.PI * (4 * r + u) * (2 * r - u) ** 2) / 12;

const shells = (r: number, d: number) => {
	const f = (u: number) => (4 * Math.PI * u * u * lens(r, u)) / Math.max(u, d);
	return d > 0 && d < 2 * r
		? integrate(f, 0, d) + integrate(f, d, 2 * r)
		: integrate(f, 0, 2 * r);
};

const seeded = (seed: number) => {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

const insideCylinder = (random: () => number, a: number, h: number) => {
	const r = a * Math.sqrt(random());
	const phi = 2 * Math.PI * random();
	return [r * Math.cos(phi), r * Math.sin(phi), h * random()] as const;
};

describe("Penrose's gravitational energy", () => {
	it("matches the displaced-sphere formula against direct integration", () => {
		const radius = 0.02;
		const density = 8500;
		const mass = (4 / 3) * Math.PI * radius ** 3 * density;
		for (const d of [0.006, 0.02, 0.038, 0.05, 0.2]) {
			const numeric =
				G * density ** 2 * (shells(radius, 0) - shells(radius, d));
			expect(sphereEnergy(mass, radius, d) / numeric).toBeCloseTo(1, 6);
		}
	});

	it("is continuous where the spheres stop overlapping and tends to two self-energies", () => {
		const m = bobMass();
		const r = 0.02;
		expect(
			sphereEnergy(m, r, 2 * r - 1e-12) / sphereEnergy(m, r, 2 * r + 1e-12),
		).toBeCloseTo(1, 9);
		expect(sphereEnergy(m, r, 1e6) / (((6 / 5) * (G * m * m)) / r)).toBeCloseTo(
			1,
			6,
		);
	});

	it("reaches the thin-disk self-energy for a thin slab of wax", () => {
		const a = 0.01;
		const h = 1e-6;
		const density = 900;
		const mass = density * Math.PI * a * a * h;
		const disk = ((8 / (3 * Math.PI)) * G * mass * mass) / a;
		expect(cylinderEnergy(density, a, h) / disk).toBeCloseTo(1, 3);
	});

	it("agrees with a Monte Carlo average over pairs of points in a cylinder", () => {
		const random = seeded(7);
		const a = 0.01;
		const density = 900;
		for (const h of [0.002, 0.01, 0.04, 0.18]) {
			const volume = Math.PI * a * a * h;
			let sum = 0;
			const n = 400_000;
			for (let i = 0; i < n; i++) {
				const [x1, y1, z1] = insideCylinder(random, a, h);
				const [x2, y2, z2] = insideCylinder(random, a, h);
				sum += 1 / Math.hypot(x1 - x2, y1 - y2, z1 - z2);
			}
			const monteCarlo = (G / 2) * density ** 2 * volume ** 2 * (sum / n);
			expect(cylinderEnergy(density, a, h) / monteCarlo).toBeGreaterThan(0.98);
			expect(cylinderEnergy(density, a, h) / monteCarlo).toBeLessThan(1.02);
		}
	});

	it("is symmetric and positive between distinct moments", () => {
		expect(pairEnergy(3, 50)).toBeCloseTo(pairEnergy(50, 3), 30);
		expect(pairEnergy(3, 50)).toBeGreaterThan(0);
	});
});

describe("reduction", () => {
	const state = history();

	it("has nothing to reduce in a single moment", () => {
		const one = new Float64Array(96);
		one[40] = 1;
		expect(reduction([one])).toBeNull();
	});

	it("reduces the whole frozen room far faster than any clock could tick", () => {
		const r = reduction(look(state, null, 0).branches);
		expect(r).not.toBeNull();
		expect(r?.seconds).toBeGreaterThan(1e-26);
		expect(r?.seconds).toBeLessThan(1e-16);
		expect(r?.seconds).toBeCloseTo(HBAR / (r?.energy ?? 1), 30);
	});

	it("chooses moments in proportion to their weight", () => {
		const w = new Float64Array([0, 0.25, 0, 0.75]);
		expect(choose(w, 0.1)).toBe(1);
		expect(choose(w, 0.3)).toBe(3);
		expect(choose(w, 0.999999)).toBe(3);
	});
});
