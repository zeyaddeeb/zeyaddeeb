import { BODIES, swing, TICKS } from "./universe";

export const G = 6.6743e-11;
export const HBAR = 1.054571817e-34;

export const BOB = {
	radius: 0.02,
	density: 8500,
	length: 0.5,
	swing: (24 * Math.PI) / 180,
};

export const WAX = {
	radius: 0.01,
	density: 900,
	full: 0.2,
	stub: 0.016,
};

export const bobMass = () => (4 / 3) * Math.PI * BOB.radius ** 3 * BOB.density;

export const waxHeight = (level: number) =>
	WAX.full - ((WAX.full - WAX.stub) * level) / (TICKS - 1);

export function sphereEnergy(mass: number, radius: number, d: number) {
	const base = (G * mass * mass) / radius;
	const l = d / (2 * radius);
	if (l >= 1) return base * (6 / 5 - 1 / (2 * l));
	return base * (2 * l ** 2 - 1.5 * l ** 3 + 0.2 * l ** 5);
}

const legendre = (n: number) => {
	const nodes = new Float64Array(n);
	const weights = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		let x = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
		let dp = 0;
		for (let iter = 0; iter < 100; iter++) {
			let p0 = 1;
			let p1 = x;
			for (let k = 2; k <= n; k++) {
				const p2 = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k;
				p0 = p1;
				p1 = p2;
			}
			dp = (n * (x * p1 - p0)) / (x * x - 1);
			const dx = p1 / dp;
			x -= dx;
			if (Math.abs(dx) < 1e-15) break;
		}
		nodes[i] = x;
		weights[i] = 2 / ((1 - x * x) * dp * dp);
	}
	return { nodes, weights };
};

const RULE = legendre(64);

export function integrate(f: (x: number) => number, a: number, b: number) {
	const half = (b - a) / 2;
	const mid = (a + b) / 2;
	let sum = 0;
	for (let i = 0; i < RULE.nodes.length; i++)
		sum += RULE.weights[i] * f(mid + half * RULE.nodes[i]);
	return sum * half;
}

const overlap = (a: number, s: number) =>
	s >= 2 * a
		? 0
		: 2 * a * a * Math.acos(s / (2 * a)) -
			(s / 2) * Math.sqrt(4 * a * a - s * s);

const pieces = (from: number, to: number, scale: number) => {
	const cuts = [from];
	for (let x = Math.max(scale, from); x < to; x *= 4)
		if (x > from) cuts.push(x);
	cuts.push(to);
	return cuts;
};

const piecewise = (f: (x: number) => number, cuts: number[]) => {
	let sum = 0;
	for (let i = 1; i < cuts.length; i++)
		sum += integrate(f, cuts[i - 1], cuts[i]);
	return sum;
};

export function cylinderEnergy(density: number, a: number, h: number) {
	if (h <= 0) return 0;
	const ring = (u: number) =>
		piecewise(
			(s) => (2 * Math.PI * s * overlap(a, s)) / Math.hypot(s, u),
			pieces(0, 2 * a, u),
		);
	const pairs = 2 * integrate((u) => (h - u) * ring(u), 0, h);
	return (G / 2) * density * density * pairs;
}

let slabs: Float64Array | null = null;

const slab = (ticks: number) => {
	if (!slabs) {
		slabs = new Float64Array(TICKS);
		const step = (WAX.full - WAX.stub) / (TICKS - 1);
		for (let n = 1; n < TICKS; n++)
			slabs[n] = cylinderEnergy(WAX.density, WAX.radius, n * step);
	}
	return slabs[ticks];
};

const PENDULUM = BODIES.findIndex((b) => b.part === "pendulum");

const phaseAt = (moment: number) => {
	const amps = BODIES[PENDULUM].at(moment);
	let best = 0;
	for (let k = 1; k < amps.re.length; k++)
		if (
			amps.re[k] ** 2 + amps.im[k] ** 2 >
			amps.re[best] ** 2 + amps.im[best] ** 2
		)
			best = k;
	return best;
};

export function bobAt(moment: number) {
	const angle = BOB.swing * swing(phaseAt(moment));
	return [BOB.length * Math.sin(angle), -BOB.length * Math.cos(angle)] as const;
}

export function pairEnergy(a: number, b: number) {
	const [ax, ay] = bobAt(a);
	const [bx, by] = bobAt(b);
	return (
		slab(Math.abs(a - b)) +
		sphereEnergy(bobMass(), BOB.radius, Math.hypot(ax - bx, ay - by))
	);
}

export const SIGNIFICANT = 0.01;

export interface Reduction {
	seconds: number;
	energy: number;
	pair: [number, number];
}

export function reduction(branches: Float64Array[]): Reduction | null {
	let best: Reduction | null = null;
	for (const branch of branches) {
		let most = 0;
		for (const w of branch) most = Math.max(most, w);
		const moments: number[] = [];
		branch.forEach((w, t) => {
			if (most > 0 && w >= SIGNIFICANT * most) moments.push(t);
		});
		for (let i = 0; i < moments.length; i++)
			for (let k = i + 1; k < moments.length; k++) {
				const energy = pairEnergy(moments[i], moments[k]);
				if (!best || energy < best.energy)
					best = {
						seconds: HBAR / energy,
						energy,
						pair: [moments[i], moments[k]],
					};
			}
	}
	return best;
}

export function choose(weights: Float64Array, roll: number) {
	let left = roll;
	for (let t = 0; t < weights.length; t++) {
		left -= weights[t];
		if (left < 0) return t;
	}
	let last = weights.length - 1;
	while (last > 0 && weights[last] === 0) last--;
	return last;
}
