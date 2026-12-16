export const TICKS = 96;
export const SWING = 48;
export const FACES = 6;

export type Part = "candle" | "pendulum" | "top" | "stone";

export interface Amps {
	re: Float64Array;
	im: Float64Array;
}

export interface Body {
	part: Part;
	levels: number;
	readings: number[][];
	at: (tick: number) => Amps;
	step: (local: Amps) => Amps;
}

export interface View {
	marginals: Float64Array[];
	branches: Float64Array[];
	weight: number;
	moments: number;
	mixed: number;
}

export interface Bits {
	held: number;
	shown: number;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

export const amps = (n: number): Amps => ({
	re: new Float64Array(n),
	im: new Float64Array(n),
});

const basis = (n: number, k: number) => {
	const a = amps(n);
	a.re[k] = 1;
	return a;
};

const shift = (a: Amps) => {
	const n = a.re.length;
	const out = amps(n);
	for (let k = 0; k < n; k++) {
		out.re[(k + 1) % n] = a.re[k];
		out.im[(k + 1) % n] = a.im[k];
	}
	return out;
};

const ENERGIES = Array.from({ length: FACES }, (_, i) => i - FACES / 2);
const face = (m: number) => (2 * Math.PI * m) / FACES;

const dirichlet = (angle: number) => {
	let re = 0;
	let im = 0;
	for (const n of ENERGIES) {
		re += Math.cos(n * angle);
		im += Math.sin(n * angle);
	}
	return [re / FACES, im / FACES] as const;
};

const topAt = (tick: number) => {
	const a = amps(FACES);
	for (let m = 0; m < FACES; m++) {
		const [re, im] = dirichlet(face(m) - (2 * Math.PI * tick) / TICKS);
		a.re[m] = re;
		a.im[m] = im;
	}
	return a;
};

const TOP_STEP = (() => {
	const u = amps(FACES * FACES);
	for (let m = 0; m < FACES; m++)
		for (let k = 0; k < FACES; k++) {
			const [re, im] = dirichlet(face(m) - face(k) - (2 * Math.PI) / TICKS);
			u.re[m * FACES + k] = re;
			u.im[m * FACES + k] = im;
		}
	return u;
})();

const turn = (a: Amps) => {
	const out = amps(FACES);
	for (let m = 0; m < FACES; m++)
		for (let k = 0; k < FACES; k++) {
			const ur = TOP_STEP.re[m * FACES + k];
			const ui = TOP_STEP.im[m * FACES + k];
			out.re[m] += ur * a.re[k] - ui * a.im[k];
			out.im[m] += ur * a.im[k] + ui * a.re[k];
		}
	return out;
};

export const swing = (k: number) => Math.sin((2 * Math.PI * k) / SWING);

const pendulumReadings = () => {
	const groups = new Map<number, number[]>();
	for (let k = 0; k < SWING; k++) {
		const twin = mod(SWING / 2 - k, SWING);
		const key = Math.min(k, twin);
		groups.set(key, [...(groups.get(key) ?? []), k]);
	}
	return [...groups.values()].sort((a, b) => swing(a[0]) - swing(b[0]));
};

const single = (n: number) => Array.from({ length: n }, (_, k) => [k]);

export const BODIES: Body[] = [
	{
		part: "candle",
		levels: TICKS,
		readings: single(TICKS),
		at: (tick) => basis(TICKS, mod(tick, TICKS)),
		step: shift,
	},
	{
		part: "pendulum",
		levels: SWING,
		readings: pendulumReadings(),
		at: (tick) => basis(SWING, mod(tick, SWING)),
		step: shift,
	},
	{
		part: "top",
		levels: FACES,
		readings: single(FACES),
		at: topAt,
		step: turn,
	},
	{
		part: "stone",
		levels: 1,
		readings: single(1),
		at: () => basis(1, 0),
		step: (a) => a,
	},
];

export const CANDLE = BODIES.findIndex((b) => b.part === "candle");

export const STRIDES = BODIES.map((_, j) =>
	BODIES.slice(j + 1).reduce((n, b) => n * b.levels, 1),
);

export const SIZE = BODIES.reduce((n, b) => n * b.levels, 1);

const DIGITS = (() => {
	const table = new Int32Array(SIZE * BODIES.length);
	for (let idx = 0; idx < SIZE; idx++)
		BODIES.forEach((b, j) => {
			table[idx * BODIES.length + j] = Math.floor(idx / STRIDES[j]) % b.levels;
		});
	return table;
})();

export const digit = (idx: number, j: number) =>
	DIGITS[idx * BODIES.length + j];

export function history(): Amps {
	const state = amps(SIZE);
	for (let t = 0; t < TICKS; t++) {
		let terms = [{ idx: 0, re: 1, im: 0 }];
		BODIES.forEach((body, j) => {
			const a = body.at(t);
			const next: typeof terms = [];
			for (const term of terms)
				for (let k = 0; k < body.levels; k++) {
					if (a.re[k] === 0 && a.im[k] === 0) continue;
					next.push({
						idx: term.idx + k * STRIDES[j],
						re: term.re * a.re[k] - term.im * a.im[k],
						im: term.re * a.im[k] + term.im * a.re[k],
					});
				}
			terms = next;
		});
		for (const term of terms) {
			state.re[term.idx] += term.re;
			state.im[term.idx] += term.im;
		}
	}
	const scale = 1 / Math.sqrt(TICKS);
	for (let i = 0; i < SIZE; i++) {
		state.re[i] *= scale;
		state.im[i] *= scale;
	}
	return state;
}

export function product(at: (body: Body) => Amps): Amps {
	const state = amps(SIZE);
	const factors = BODIES.map(at);
	for (let idx = 0; idx < SIZE; idx++) {
		let re = 1;
		let im = 0;
		for (let j = 0; j < BODIES.length; j++) {
			const k = digit(idx, j);
			const fr = factors[j].re[k];
			const fi = factors[j].im[k];
			[re, im] = [re * fr - im * fi, re * fi + im * fr];
		}
		state.re[idx] = re;
		state.im[idx] = im;
	}
	return state;
}

export function tick(state: Amps): Amps {
	let current = state;
	BODIES.forEach((body, j) => {
		const d = body.levels;
		const s = STRIDES[j];
		const out = amps(SIZE);
		const local = amps(d);
		for (let outer = 0; outer < SIZE; outer += d * s)
			for (let inner = 0; inner < s; inner++) {
				for (let k = 0; k < d; k++) {
					local.re[k] = current.re[outer + k * s + inner];
					local.im[k] = current.im[outer + k * s + inner];
				}
				const moved = body.step(local);
				for (let k = 0; k < d; k++) {
					out.re[outer + k * s + inner] = moved.re[k];
					out.im[outer + k * s + inner] = moved.im[k];
				}
			}
		current = out;
	});
	return current;
}

export function change(a: Amps, b: Amps): number {
	let most = 0;
	for (let i = 0; i < SIZE; i++)
		most = Math.max(most, Math.hypot(a.re[i] - b.re[i], a.im[i] - b.im[i]));
	return most;
}

export function norm(state: Amps): number {
	let sum = 0;
	for (let i = 0; i < SIZE; i++) sum += state.re[i] ** 2 + state.im[i] ** 2;
	return Math.sqrt(sum);
}

function reduced(state: Amps, j: number, keep: number[]): Amps {
	const n = keep.length;
	const s = STRIDES[j];
	const rho = amps(n * n);
	for (let base = 0; base < SIZE; base++) {
		if (digit(base, j) !== 0) continue;
		for (let a = 0; a < n; a++) {
			const ar = state.re[base + keep[a] * s];
			const ai = state.im[base + keep[a] * s];
			if (ar === 0 && ai === 0) continue;
			for (let b = 0; b < n; b++) {
				const br = state.re[base + keep[b] * s];
				const bi = state.im[base + keep[b] * s];
				rho.re[a * n + b] += ar * br + ai * bi;
				rho.im[a * n + b] += ai * br - ar * bi;
			}
		}
	}
	return rho;
}

export function eigenvalues(m: Amps, n: number): Float64Array {
	const size = 2 * n;
	const a = new Float64Array(size * size);
	for (let i = 0; i < n; i++)
		for (let k = 0; k < n; k++) {
			const re = m.re[i * n + k];
			const im = m.im[i * n + k];
			a[i * size + k] = re;
			a[(i + n) * size + (k + n)] = re;
			a[(i + n) * size + k] = im;
			a[i * size + (k + n)] = -im;
		}
	for (let sweep = 0; sweep < 64; sweep++) {
		let off = 0;
		for (let p = 0; p < size; p++)
			for (let q = p + 1; q < size; q++) off += a[p * size + q] ** 2;
		if (off < 1e-26) break;
		for (let p = 0; p < size - 1; p++)
			for (let q = p + 1; q < size; q++) {
				const apq = a[p * size + q];
				if (Math.abs(apq) < 1e-15) continue;
				const theta = (a[q * size + q] - a[p * size + p]) / (2 * apq);
				const t =
					(theta < 0 ? -1 : 1) / (Math.abs(theta) + Math.hypot(theta, 1));
				const c = 1 / Math.hypot(t, 1);
				const s = t * c;
				for (let k = 0; k < size; k++) {
					const kp = a[k * size + p];
					const kq = a[k * size + q];
					a[k * size + p] = c * kp - s * kq;
					a[k * size + q] = s * kp + c * kq;
				}
				for (let k = 0; k < size; k++) {
					const pk = a[p * size + k];
					const qk = a[q * size + k];
					a[p * size + k] = c * pk - s * qk;
					a[q * size + k] = s * pk + c * qk;
				}
			}
	}
	const values = new Float64Array(size);
	for (let i = 0; i < size; i++) values[i] = a[i * size + i];
	return values.sort().filter((_, i) => i % 2 === 0);
}

const log2 = (x: number) => Math.log(x) / Math.LN2;

export function entropy(values: ArrayLike<number>): number {
	let total = 0;
	for (let i = 0; i < values.length; i++) total += values[i];
	let s = 0;
	for (let i = 0; i < values.length; i++) {
		const p = values[i] / total;
		if (p > 1e-14) s -= p * log2(p);
	}
	return s;
}

const quantumEntropy = (rho: Amps, n: number) => entropy(eigenvalues(rho, n));

export function look(
	state: Amps,
	clock: number | null,
	reading: number,
	moment: number | null = null,
): View {
	const marginals = BODIES.map((b) => new Float64Array(b.levels));
	const kept = clock === null ? [0] : BODIES[clock].readings[reading];
	const branches = kept.map(() => new Float64Array(TICKS));
	let weight = 0;
	for (let idx = 0; idx < SIZE; idx++) {
		const p = state.re[idx] ** 2 + state.im[idx] ** 2;
		if (p === 0) continue;
		const branch = clock === null ? 0 : kept.indexOf(digit(idx, clock));
		if (branch < 0) continue;
		if (moment !== null && digit(idx, CANDLE) !== moment) continue;
		weight += p;
		branches[branch][digit(idx, CANDLE)] += p;
		for (let j = 0; j < BODIES.length; j++) marginals[j][digit(idx, j)] += p;
	}
	for (const m of [...marginals, ...branches])
		for (let k = 0; k < m.length; k++) m[k] /= weight;
	const moments = 2 ** entropy(marginals[CANDLE]);
	const mixed =
		clock === null || moment !== null
			? 1
			: 2 ** quantumEntropy(reduced(state, clock, kept), kept.length);
	return { marginals, branches, weight, moments, mixed };
}

export function block(state: Amps, j: number, reading: number[]): Amps {
	return reduced(state, j, reading);
}

export function bits(state: Amps, j: number): Bits {
	const body = BODIES[j];
	const all = Array.from({ length: body.levels }, (_, k) => k);
	const rho = reduced(state, j, all);
	const held = quantumEntropy(rho, body.levels);
	let lost = 0;
	for (const reading of body.readings) {
		const n = reading.length;
		const block = amps(n * n);
		let p = 0;
		reading.forEach((a, x) => {
			reading.forEach((b, y) => {
				block.re[x * n + y] = rho.re[a * body.levels + b];
				block.im[x * n + y] = rho.im[a * body.levels + b];
			});
			p += rho.re[a * body.levels + a];
		});
		if (p > 1e-14) lost += p * quantumEntropy(block, n);
	}
	return { held, shown: held - lost };
}

export function readingOf(view: View, j: number): number {
	const body = BODIES[j];
	let best = 0;
	let most = -1;
	body.readings.forEach((reading, r) => {
		const p = reading.reduce((sum, k) => sum + view.marginals[j][k], 0);
		if (p > most + 1e-12) {
			most = p;
			best = r;
		}
	});
	return best;
}
