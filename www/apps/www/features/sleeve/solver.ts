const SPAN = 2 ** 16;
const FIRST = 32;
const LAST = 2048;
const CLOSE = 0.005;

function transform(re: Float64Array, im: Float64Array) {
	const n = re.length;

	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;

		for (; j & bit; bit >>= 1) j ^= bit;

		j ^= bit;

		if (i < j) {
			[re[i], re[j]] = [re[j], re[i]];
			[im[i], im[j]] = [im[j], im[i]];
		}
	}

	for (let size = 2; size <= n; size *= 2) {
		const half = size / 2;
		const turn = (-2 * Math.PI) / size;

		for (let k = 0; k < half; k++) {
			const c = Math.cos(turn * k);
			const s = Math.sin(turn * k);

			for (let a = k; a < n; a += size) {
				const b = a + half;
				const x = re[b] * c - im[b] * s;
				const y = re[b] * s + im[b] * c;

				re[b] = re[a] - x;
				im[b] = im[a] - y;
				re[a] += x;
				im[a] += y;
			}
		}
	}
}

export function likeness(samples: Float32Array) {
	const n = samples.length;
	const size = 2 ** Math.ceil(Math.log2(n + LAST * 2));
	const re = new Float64Array(size);
	const im = new Float64Array(size);
	const mean = samples.reduce((sum, v) => sum + v, 0) / n;

	for (let i = 0; i < n; i++) re[i] = samples[i] - mean;

	const energy = new Float64Array(n + 1);

	for (let i = 0; i < n; i++) energy[i + 1] = energy[i] + re[i] * re[i];

	transform(re, im);

	for (let i = 0; i < size; i++) {
		re[i] = re[i] * re[i] + im[i] * im[i];
		im[i] = 0;
	}

	transform(re, im);

	return Float64Array.from({ length: LAST * 2 }, (_, lag) => {
		const power = Math.sqrt(energy[n - lag] * (energy[n] - energy[lag]));

		return power > 1e-9 ? re[lag] / size / power : 0;
	});
}

function peak(r: Float64Array, lag: number) {
	const bend = r[lag - 1] - 2 * r[lag] + r[lag + 1];

	return bend === 0 ? lag : lag + (0.5 * (r[lag - 1] - r[lag + 1])) / bend;
}

function highest(r: Float64Array, from: number, to: number) {
	let best = from;

	for (let lag = from; lag <= to; lag++) if (r[lag] > r[best]) best = lag;

	return best;
}

export function solve(samples: Float32Array) {
	const r = likeness(samples);
	let dip = FIRST;

	while (dip < LAST && r[dip] > 0.3) dip++;

	const peaks: number[] = [];

	for (let lag = dip; lag < LAST; lag++)
		if (r[lag] > r[lag - 1] && r[lag] >= r[lag + 1]) peaks.push(lag);

	if (peaks.length === 0) return null;

	const best = peaks.reduce((a, b) => (r[b] > r[a] ? b : a));
	let lag = best;

	for (let parts = Math.floor(best / FIRST); parts > 1; parts--) {
		const wanted = best / parts;
		const reach = Math.max(1.5, CLOSE * wanted);
		const near = peaks.filter(
			(p) => Math.abs(p - wanted) <= reach && r[p] >= 0.7 * r[best],
		);

		if (near.length) {
			lag = near.reduce((a, b) => (r[b] > r[a] ? b : a));
			break;
		}
	}

	let period = peak(r, lag);

	for (let times = 2; times * period < LAST * 2 - 4; times++) {
		const at = Math.round(times * period);
		const found = highest(r, at - 3, at + 3);

		if (Math.abs(found - at) === 3 || r[found] < 0.5 * r[lag]) continue;

		period = peak(r, found) / times;
	}

	return period;
}

export function solveAt(samples: Float32Array, center: number) {
	const start = Math.max(
		0,
		Math.min(samples.length - SPAN, Math.round(center - SPAN / 2)),
	);

	return solve(samples.subarray(start, start + SPAN));
}
