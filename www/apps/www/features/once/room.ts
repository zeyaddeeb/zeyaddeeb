import { css, type Palette, type Rgb } from "./colors";
import { BODIES, FACES, type Part, swing, TICKS } from "./universe";

export const ROOM = { width: 800, height: 496 };
export const TABLE = 468;

const DISH = { x: 128, top: 456, width: 84, height: 12 };
const WAX = { width: 44, full: 304, stub: 22 };
const WICK = 10;
const GRADUATION = 7;
const FLAME = { width: 26, height: 46 };

export const PIVOT = { x: 372, y: 38 };
export const ROD = 300;
export const SWING_ANGLE = (24 * Math.PI) / 180;
const BOB = 25;

export const DISC = { x: 624, y: 280, r: 90 };
const STAND = { width: 48, height: 12 };

const STONE = { x: 708, size: 80 };

export const waxTop = (level: number) =>
	DISH.top - (WAX.full - ((WAX.full - WAX.stub) * level) / (TICKS - 1));

export const PIXELS_PER_LEVEL = (WAX.full - WAX.stub) / (TICKS - 1);

export const flameCenter = (level: number) => ({
	x: DISH.x,
	y: waxTop(level) - WICK - FLAME.height * 0.38,
});

export const bobAt = (phase: number) => {
	const angle = SWING_ANGLE * swing(phase);
	return {
		x: PIVOT.x + ROD * Math.sin(angle),
		y: PIVOT.y + ROD * Math.cos(angle),
	};
};

export const BOB_REACH = ROD * Math.sin(SWING_ANGLE);

export const CENTERS: Record<Part, number> = {
	candle: DISH.x,
	pendulum: PIVOT.x,
	top: DISC.x,
	stone: STONE.x + STONE.size / 2,
};

export const ZONES: Record<
	Part,
	{ x: number; y: number; width: number; height: number }
> = {
	candle: { x: 78, y: 104, width: 100, height: 364 },
	pendulum: { x: 214, y: 20, width: 316, height: 380 },
	top: { x: 530, y: 166, width: 186, height: 302 },
	stone: { x: 700, y: 380, width: 96, height: 96 },
};

const index = (part: Part) => BODIES.findIndex((b) => b.part === part);
const CANDLE = index("candle");
const PENDULUM = index("pendulum");
const TOP = index("top");

const rgba = (rgb: Rgb, alpha: number) =>
	`rgb(${rgb[0]} ${rgb[1]} ${rgb[2]} / ${Math.min(1, Math.max(0, alpha))})`;

const peak = (values: ArrayLike<number>) => {
	let most = 0;
	for (let i = 0; i < values.length; i++) most = Math.max(most, values[i]);
	return most;
};

const spread = (values: ArrayLike<number>) => {
	let total = 0;
	for (let i = 0; i < values.length; i++) total += values[i];
	let h = 0;
	for (let i = 0; i < values.length; i++) {
		const p = values[i] / total;
		if (p > 1e-12) h -= p * Math.log(p);
	}
	return Math.exp(h);
};

const trace = (relative: number, n: number) =>
	relative < 0.004
		? 0
		: Math.sqrt(relative) * Math.min(1, Math.max(0.26, 1.5 / Math.sqrt(n)));

interface Pen {
	ctx: CanvasRenderingContext2D;
	p: Palette;
	hair: number;
}

function drawCandle({ ctx, p, hair }: Pen, w: Float64Array, fixtures: boolean) {
	if (fixtures) {
		ctx.strokeStyle = rgba(p.paper, 0.85);
		ctx.lineWidth = 2;
		ctx.strokeRect(
			DISH.x - DISH.width / 2 + 1,
			DISH.top + 1,
			DISH.width - 2,
			DISH.height - 2,
		);
	}

	const left = DISH.x - WAX.width / 2;
	const top = waxTop(0);
	const body = ctx.createLinearGradient(0, top, 0, DISH.top);
	let held = 0;
	body.addColorStop(0, rgba(p.paper, 0));
	for (let k = 0; k < TICKS; k++) {
		const at = (waxTop(k) - top) / (DISH.top - top);
		body.addColorStop(at, rgba(p.paper, held));
		held += w[k];
		body.addColorStop(at, rgba(p.paper, held));
	}
	body.addColorStop(1, rgba(p.paper, held));
	ctx.fillStyle = body;
	ctx.fillRect(left, top, WAX.width, DISH.top - top);

	const most = peak(w);
	const n = spread(w);
	ctx.lineWidth = hair;
	for (let k = 0; k < TICKS; k++) {
		const line = trace(w[k] / most, n);
		if (line === 0) continue;
		const y = waxTop(k);
		ctx.strokeStyle = rgba(p.paper, line);
		ctx.beginPath();
		ctx.moveTo(left + WAX.width + 3, y);
		ctx.lineTo(left + WAX.width + 3 + GRADUATION, y);
		ctx.moveTo(DISH.x, y);
		ctx.lineTo(DISH.x, y - WICK);
		ctx.stroke();
	}

	ctx.globalCompositeOperation = "lighter";
	for (let k = 0; k < TICKS; k++) {
		if (w[k] < most * 0.004) continue;
		const base = waxTop(k) - WICK;
		const flame = new Path2D();
		flame.moveTo(DISH.x - FLAME.width / 2, base);
		flame.lineTo(DISH.x + FLAME.width / 2, base);
		flame.lineTo(DISH.x, base - FLAME.height);
		flame.closePath();
		const core = new Path2D();
		core.moveTo(DISH.x - FLAME.width / 5, base);
		core.lineTo(DISH.x + FLAME.width / 5, base);
		core.lineTo(DISH.x, base - FLAME.height * 0.38);
		core.closePath();
		ctx.fillStyle = rgba(p.yellow, w[k]);
		ctx.fill(flame);
		ctx.fillStyle = rgba(p.red, w[k]);
		ctx.fill(core);
		const edge = new Path2D();
		edge.moveTo(DISH.x - FLAME.width / 2, base);
		edge.lineTo(DISH.x, base - FLAME.height);
		edge.lineTo(DISH.x + FLAME.width / 2, base);
		ctx.strokeStyle = rgba(p.yellow, trace(w[k] / most, n) * 0.8);
		ctx.stroke(edge);
	}
	ctx.globalCompositeOperation = "source-over";
}

function drawPendulum(
	{ ctx, p, hair }: Pen,
	w: Float64Array,
	fixtures: boolean,
) {
	if (fixtures) {
		ctx.strokeStyle = rgba(p.paper, 0.85);
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.moveTo(PIVOT.x - 80, PIVOT.y);
		ctx.lineTo(PIVOT.x + 80, PIVOT.y);
		ctx.stroke();
	}

	const readings = BODIES[PENDULUM].readings;
	const weights = readings.map((r) => r.reduce((s, k) => s + w[k], 0));
	const most = peak(weights);
	const n = spread(weights);
	const order = weights
		.map((_, i) => i)
		.sort((a, b) => weights[a] - weights[b]);

	for (const i of order) {
		const weight = weights[i];
		const line = trace(weight / most, n);
		if (line === 0) continue;
		const bob = bobAt(readings[i][0]);
		ctx.lineWidth = 2;
		ctx.strokeStyle = rgba(p.paper, weight);
		ctx.beginPath();
		ctx.moveTo(PIVOT.x, PIVOT.y);
		ctx.lineTo(bob.x, bob.y);
		ctx.stroke();
		ctx.fillStyle = rgba(p.red, weight ** 0.9);
		ctx.beginPath();
		ctx.arc(bob.x, bob.y, BOB, 0, 2 * Math.PI);
		ctx.fill();
	}

	ctx.lineWidth = hair;
	for (const i of order) {
		const line = trace(weights[i] / most, n);
		if (line === 0 || weights[i] > 0.999) continue;
		const bob = bobAt(readings[i][0]);
		const reach = Math.hypot(bob.x - PIVOT.x, bob.y - PIVOT.y);
		ctx.strokeStyle = rgba(p.paper, line);
		ctx.beginPath();
		ctx.moveTo(PIVOT.x, PIVOT.y);
		ctx.lineTo(
			PIVOT.x + ((bob.x - PIVOT.x) * (reach - BOB)) / reach,
			PIVOT.y + ((bob.y - PIVOT.y) * (reach - BOB)) / reach,
		);
		ctx.moveTo(bob.x + BOB, bob.y);
		ctx.arc(bob.x, bob.y, BOB, 0, 2 * Math.PI);
		ctx.stroke();
	}

	if (!fixtures) return;
	ctx.fillStyle = css(p.paper);
	ctx.beginPath();
	ctx.arc(PIVOT.x, PIVOT.y, 5, 0, 2 * Math.PI);
	ctx.fill();
}

export function topSlivers(w: ArrayLike<number>) {
	let lead = 0;
	let total = 0;
	for (let m = 0; m < FACES; m++) {
		total += w[m];
		if (w[m] > w[lead]) lead = m;
	}
	return Array.from({ length: FACES }, (_, i) => {
		const m = (lead + i - 2 + FACES) % FACES;
		return { m, share: total > 0 ? w[m] / total : 1 / FACES };
	});
}

function drawTop({ ctx, p, hair }: Pen, w: Float64Array) {
	ctx.strokeStyle = rgba(p.paper, 0.85);
	ctx.lineWidth = 2;
	ctx.beginPath();
	ctx.moveTo(DISC.x, DISC.y + DISC.r);
	ctx.lineTo(DISC.x, TABLE - STAND.height);
	ctx.stroke();
	ctx.strokeRect(
		DISC.x - STAND.width / 2 + 1,
		TABLE - STAND.height + 1,
		STAND.width - 2,
		STAND.height - 2,
	);

	const step = (2 * Math.PI) / FACES;
	const seam = 0.01;
	const slivers = topSlivers(w);
	for (let slot = 0; slot < FACES; slot++) {
		let from = -Math.PI / 2 + (slot - 0.5) * step;
		for (const { m, share } of slivers) {
			const to = from + share * step;
			if (share > 0.0005) {
				ctx.fillStyle = css(p.faces[(m + slot) % FACES]);
				ctx.beginPath();
				ctx.moveTo(DISC.x, DISC.y);
				ctx.arc(DISC.x, DISC.y, DISC.r, from - seam, to + seam);
				ctx.closePath();
				ctx.fill();
			}
			from = to;
		}
	}

	ctx.lineWidth = 1.5;
	ctx.strokeStyle = css(p.charcoal);
	ctx.beginPath();
	for (let slot = 0; slot < FACES; slot++) {
		const edge = -Math.PI / 2 + (slot + 0.5) * step;
		ctx.moveTo(DISC.x, DISC.y);
		ctx.lineTo(
			DISC.x + (DISC.r + 1) * Math.cos(edge),
			DISC.y + (DISC.r + 1) * Math.sin(edge),
		);
	}
	ctx.stroke();

	ctx.lineWidth = hair;
	ctx.strokeStyle = rgba(p.paper, 0.55);
	ctx.beginPath();
	ctx.arc(DISC.x, DISC.y, DISC.r + 6, 0, 2 * Math.PI);
	ctx.stroke();

	ctx.fillStyle = css(p.charcoal);
	ctx.beginPath();
	ctx.arc(DISC.x, DISC.y, 10, 0, 2 * Math.PI);
	ctx.fill();
	ctx.lineWidth = 2;
	ctx.strokeStyle = css(p.paper);
	ctx.stroke();

	ctx.fillStyle = css(p.paper);
	ctx.beginPath();
	ctx.moveTo(DISC.x - 9, DISC.y - DISC.r - 22);
	ctx.lineTo(DISC.x + 9, DISC.y - DISC.r - 22);
	ctx.lineTo(DISC.x, DISC.y - DISC.r - 10);
	ctx.closePath();
	ctx.fill();
}

function drawStone({ ctx, p }: Pen) {
	ctx.fillStyle = css(p.blue);
	ctx.fillRect(STONE.x, TABLE - STONE.size, STONE.size, STONE.size);
}

const GHOST = 0.16;

export function drawRoom(
	ctx: CanvasRenderingContext2D,
	scale: number,
	cssScale: number,
	p: Palette,
	marginals: Float64Array[],
	ghost: Float64Array[],
	presence: number,
) {
	ctx.setTransform(scale, 0, 0, scale, 0, 0);
	ctx.clearRect(0, 0, ROOM.width, ROOM.height);
	ctx.lineCap = "butt";
	ctx.lineJoin = "miter";
	const pen: Pen = { ctx, p, hair: 1 / cssScale };

	ctx.strokeStyle = rgba(p.paper, 0.32);
	ctx.lineWidth = pen.hair;
	ctx.beginPath();
	ctx.moveTo(0, TABLE + 0.5);
	ctx.lineTo(ROOM.width, TABLE + 0.5);
	ctx.stroke();

	if (presence > 0.002) {
		ctx.globalAlpha = GHOST * presence;
		drawPendulum(pen, ghost[PENDULUM], false);
		drawCandle(pen, ghost[CANDLE], false);
		ctx.globalAlpha = 1;
	}

	drawPendulum(pen, marginals[PENDULUM], true);
	drawCandle(pen, marginals[CANDLE], true);
	drawTop(pen, marginals[TOP]);
	drawStone(pen);
}
