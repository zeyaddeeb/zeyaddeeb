import {
	type Capture,
	isRp1,
	KIND,
	LEVEL,
	PIN,
	type Records,
	RUN,
	UNIT,
} from "./capture";
import { character, describe, short } from "./names";
import { codeAt } from "./program";
import { DIVISIONS, duration } from "./timebase";

export interface Palette {
	back: string;
	paper: string;
	red: string;
	blue: string;
	yellow: string;
	green: string;
}

export interface View {
	width: number;
	height: number;
	ratio: number;
	perDivision: number;
	playhead: number;
	compact: boolean;
}

interface Lane {
	id: "cores" | "cpu" | "bus" | "led" | "txd" | "act";
	label: string;
	sub: string;
	top: number;
	height: number;
}

const GUTTER = 84;
const GUTTER_COMPACT = 58;
const AXIS = 22;
const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

const parsed = new Map<string, [number, number, number]>();

function rgb(color: string): [number, number, number] {
	const known = parsed.get(color);

	if (known) return known;

	let value: [number, number, number] = [255, 255, 255];
	const hex = color.trim().match(/^#([0-9a-f]{6})$/i);
	const fn = color.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);

	if (hex) {
		const n = Number.parseInt(hex[1], 16);

		value = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
	} else if (fn) value = [Number(fn[1]), Number(fn[2]), Number(fn[3])];

	parsed.set(color, value);
	return value;
}

const alpha = (color: string, a: number) => {
	const [r, g, b] = rgb(color);

	return `rgba(${r}, ${g}, ${b}, ${a})`;
};

export function lanes(height: number, compact: boolean): Lane[] {
	const usable = height - AXIS - 6;
	const weights = {
		cores: 0.55,
		cpu: 1.25,
		bus: 1.9,
		led: 0.85,
		txd: 1.05,
		act: 0.85,
	};
	const total = Object.values(weights).reduce((a, b) => a + b, 0);
	const unit = usable / total;
	let top = 6;
	const make = (id: Lane["id"], label: string, sub: string): Lane => {
		const lane = { id, label, sub, top, height: weights[id] * unit };

		top += lane.height;
		return lane;
	};

	return [
		make("cores", "Cores", compact ? "0 to 3" : "A76 × 4"),
		make("cpu", "Core 0", compact ? "instr." : "instructions"),
		make("bus", "Bus", ""),
		make("led", "GPIO17", compact ? "pin 11" : "header pin 11"),
		make("txd", "TXD", compact ? "pin 8" : "GPIO14, pin 8"),
		make("act", "ACT", compact ? "LED" : "green LED"),
	];
}

function clipText(ctx: CanvasRenderingContext2D, text: string, room: number) {
	if (ctx.measureText(text).width <= room) return text;

	let cut = text.length;

	while (cut > 1 && ctx.measureText(`${text.slice(0, cut)}…`).width > room)
		cut--;

	return cut > 2 ? `${text.slice(0, cut)}…` : "";
}

function hatch(
	ctx: CanvasRenderingContext2D,
	x0: number,
	x1: number,
	y0: number,
	y1: number,
	color: string,
) {
	ctx.save();
	ctx.beginPath();
	ctx.rect(x0, y0, x1 - x0, y1 - y0);
	ctx.clip();
	ctx.strokeStyle = color;
	ctx.lineWidth = 1;
	ctx.beginPath();

	const step = 6;
	const span = y1 - y0;
	const start = Math.floor((x0 - span) / step) * step;

	for (let x = start; x < x1; x += step) {
		ctx.moveTo(x, y1);
		ctx.lineTo(x + span, y0);
	}

	ctx.stroke();
	ctx.restore();
}

function digital(
	ctx: CanvasRenderingContext2D,
	records: Records,
	lane: Lane,
	x: (t: number) => number,
	t0: number,
	t1: number,
	color: string,
	floatColor: string,
) {
	const high = lane.top + lane.height * 0.22;
	const low = lane.top + lane.height * 0.78;
	const middle = (high + low) / 2;
	let i = Math.max(0, records.lower(t0) - 1);
	let level =
		records.count > 0 && records.time(i) <= t0
			? records.get(i, 1)
			: LEVEL.floating;
	let from = x(t0);

	if (records.count > 0 && records.time(i) <= t0) i++;

	const segment = (to: number) => {
		if (level === LEVEL.floating) {
			hatch(ctx, from, to, high + 3, low - 3, floatColor);
			ctx.strokeStyle = floatColor;
			ctx.beginPath();
			ctx.moveTo(from, middle);
			ctx.lineTo(to, middle);
			ctx.stroke();
			return;
		}

		const y = level === LEVEL.high || level === LEVEL.uart ? high : low;

		ctx.fillStyle = alpha(color, level === LEVEL.high ? 0.16 : 0);
		ctx.fillRect(from, y, to - from, low - y);
		ctx.strokeStyle = color;
		ctx.beginPath();
		ctx.moveTo(from, y);
		ctx.lineTo(to, y);
		ctx.stroke();
	};

	ctx.lineWidth = 2;

	for (; i < records.count && records.time(i) <= t1; i++) {
		const at = x(records.time(i));
		const next = records.get(i, 1);

		segment(at);

		if (next !== level && next !== LEVEL.floating && level !== LEVEL.floating) {
			ctx.strokeStyle = color;
			ctx.beginPath();
			ctx.moveTo(at, high);
			ctx.lineTo(at, low);
			ctx.stroke();
		}

		level = next;
		from = at;
	}

	segment(x(t1));
	return level;
}

function uartLane(
	ctx: CanvasRenderingContext2D,
	capture: Capture,
	lane: Lane,
	x: (t: number) => number,
	t0: number,
	t1: number,
	palette: Palette,
) {
	const pin = capture.pin(PIN.txd);
	const floatColor = alpha(palette.paper, 0.22);
	const mode = digital(ctx, pin, lane, x, t0, t1, palette.blue, floatColor);
	const frames = capture.uart(UNIT.rp1Uart);
	const high = lane.top + lane.height * 0.22;
	const low = lane.top + lane.height * 0.78;
	const first = Math.max(0, frames.lower(t0 - 12 * (frames.last(1) || 1)));

	ctx.font = `600 11px ${MONO}`;
	ctx.textBaseline = "bottom";
	ctx.textAlign = "center";

	for (let i = first; i < frames.count; i++) {
		const start = frames.time(i);

		if (start > t1) break;

		const bit = frames.get(i, 1);
		const byte = frames.get(i, 2);
		const bits = frames.get(i, 3) || 10;
		const end = start + bit * bits;

		if (end < t0) continue;

		const xs = x(start);
		const xe = x(end);

		ctx.fillStyle = palette.back;
		ctx.fillRect(xs, high - 1, xe - xs, low - high + 2);

		if (xe - xs < bits * 2) {
			ctx.fillStyle = alpha(palette.blue, 0.75);
			ctx.fillRect(xs, high, Math.max(1, xe - xs), low - high);
		} else {
			ctx.strokeStyle = palette.blue;
			ctx.lineWidth = 2;
			ctx.beginPath();

			let previous = 1;

			for (let b = 0; b < bits; b++) {
				const level = b === 0 ? 0 : b >= bits - 1 ? 1 : (byte >> (b - 1)) & 1;
				const bx0 = x(start + b * bit);
				const bx1 = x(start + (b + 1) * bit);
				const y = level ? high : low;

				if (b === 0 || level !== previous) {
					ctx.moveTo(bx0, previous ? high : low);
					ctx.lineTo(bx0, y);
				} else ctx.moveTo(bx0, y);

				ctx.lineTo(bx1, y);
				previous = level;
			}

			ctx.stroke();

			if (xe - xs > bits * 9) {
				ctx.fillStyle = alpha(palette.paper, 0.5);
				ctx.font = `500 9px ${MONO}`;

				for (let b = 1; b < bits - 1; b++) {
					const cx = (x(start + b * bit) + x(start + (b + 1) * bit)) / 2;

					ctx.fillText(String((byte >> (b - 1)) & 1), cx, low - 2);
				}

				ctx.font = `600 11px ${MONO}`;
			}
		}

		if (xe - xs >= 12) {
			ctx.fillStyle = palette.paper;
			ctx.fillText(character(byte), (xs + xe) / 2, high - 2);
		}
	}

	ctx.textAlign = "left";
	return mode;
}

interface Occupancy {
	running: Float32Array;
	asleep: Float32Array;
	off: Float32Array;
}

function occupancy(
	records: Records,
	x: (t: number) => number,
	t0: number,
	t1: number,
	left: number,
	columns: number,
): Occupancy {
	const shares: Occupancy = {
		running: new Float32Array(columns + 1),
		asleep: new Float32Array(columns + 1),
		off: new Float32Array(columns + 1),
	};
	let i = Math.max(0, records.lower(t0) - 1);
	let state =
		records.count > 0 && records.time(i) <= t0 ? records.get(i, 1) : RUN.off;
	let from = left;

	if (records.count > 0 && records.time(i) <= t0) i++;

	const spread = (to: number) => {
		if (to <= from) return;

		const target =
			state === RUN.running
				? shares.running
				: state === RUN.waitEvent || state === RUN.waitInterrupt
					? shares.asleep
					: shares.off;
		const a = Math.max(0, from - left);
		const b = Math.min(columns + 1, to - left);

		for (let c = Math.floor(a); c < b && c <= columns; c++) {
			const cover = Math.min(b, c + 1) - Math.max(a, c);

			if (cover > 0) target[c] += cover;
		}
	};

	for (; i < records.count && records.time(i) <= t1; i++) {
		const at = x(records.time(i));

		spread(at);
		state = records.get(i, 1);
		from = at;
	}

	spread(x(t1));
	return shares;
}

function* runs(share: Float32Array, threshold: number) {
	let start = -1;

	for (let c = 0; c <= share.length; c++) {
		const inside = c < share.length && share[c] >= threshold;

		if (inside && start < 0) start = c;

		if (!inside && start >= 0) {
			yield [start, c] as const;
			start = -1;
		}
	}
}

function coresLane(
	ctx: CanvasRenderingContext2D,
	capture: Capture,
	lane: Lane,
	x: (t: number) => number,
	t0: number,
	t1: number,
	palette: Palette,
) {
	const rows = capture.states.length;
	const gap = 2;
	const row = (lane.height - 6 - gap * (rows - 1)) / rows;
	const left = x(t0);
	const columns = Math.max(1, Math.ceil(x(t1) - left));

	capture.states.forEach((records, core) => {
		const y = lane.top + 3 + core * (row + gap);
		const shares = occupancy(records, x, t0, t1, left, columns);

		ctx.fillStyle = alpha(palette.paper, 0.07);
		for (const [a, b] of runs(shares.off, 0.5))
			ctx.fillRect(left + a, y + row / 2 - 0.5, b - a, 1);

		ctx.fillStyle = alpha(palette.yellow, 0.22);
		for (const [a, b] of runs(shares.asleep, 0.5))
			ctx.fillRect(left + a, y, b - a, row);

		for (let c = 0; c <= columns; c++) {
			const share = Math.min(1, shares.running[c]);

			if (share <= 0) continue;

			ctx.fillStyle = alpha(palette.paper, 0.9 * Math.sqrt(share));
			ctx.fillRect(left + c, y, 1, row);
		}
	});
}

function cpuLane(
	ctx: CanvasRenderingContext2D,
	capture: Capture,
	lane: Lane,
	x: (t: number) => number,
	t0: number,
	t1: number,
	palette: Palette,
) {
	const records = capture.instructions[0];
	const bus = capture.bus[0];
	const states = capture.states[0];
	const y0 = lane.top + 4;
	const h = lane.height - 8;

	const left = x(t0);
	const right = x(t1);
	const columns = Math.max(1, Math.ceil(right - left));
	const asleep = occupancy(states, x, t0, t1, left, columns).asleep;

	for (const [a, b] of runs(asleep, 0.5)) {
		const xs = left + a;
		const xe = left + b;

		hatch(ctx, xs, xe, y0 + h * 0.3, y0 + h * 0.7, alpha(palette.yellow, 0.35));

		if (xe - xs > 70) {
			ctx.fillStyle = alpha(palette.yellow, 0.8);
			ctx.font = `500 11px ${MONO}`;
			ctx.textBaseline = "middle";
			ctx.fillText(
				clipText(ctx, "asleep in wfe", xe - xs - 12),
				xs + 6,
				y0 + h / 2,
			);
		}
	}

	const first = Math.max(0, records.lower(t0) - 64);
	const tickPerPx = (t1 - t0) / (right - left);
	const busy = new Float32Array(columns + 1);
	let busCursor = Math.max(0, bus.lower(t0) - 64);

	ctx.textBaseline = "middle";
	ctx.font = `500 11px ${MONO}`;

	for (let i = first; i < records.count; i++) {
		const start = records.time(i);

		if (start > t1) break;

		const ticks = records.get(i, 1);
		const end = start + ticks;

		if (end < t0) continue;

		const xs = x(start);
		const xe = x(end);

		while (busCursor < bus.count && bus.time(busCursor) < start) busCursor++;

		let slow = false;

		for (let k = busCursor; k < bus.count && bus.time(k) < end; k++)
			if (bus.get(k, 6) !== KIND.fetch && isRp1(bus.get(k, 8))) slow = true;

		if (xe - xs < 3 && !slow) {
			const a = Math.max(0, xs - left);
			const b = Math.min(columns, xe - left);

			for (let c = Math.floor(a); c <= Math.floor(b) && c <= columns; c++) {
				const cover = Math.min(b, c + 1) - Math.max(a, c);

				if (cover > 0) busy[c] += cover;
			}

			continue;
		}

		const cs = Math.max(left, xs);
		const ce = Math.min(right, xe);

		if (slow) {
			ctx.fillStyle = alpha(palette.red, 0.28);
			ctx.fillRect(cs, y0, Math.max(1, ce - cs), h);
			ctx.fillStyle = palette.red;
			ctx.fillRect(xs, y0, Math.max(1.5, Math.min(3, xe - xs)), h);
		} else {
			ctx.fillStyle = alpha(palette.paper, 0.85);
			ctx.fillRect(cs + 0.5, y0, Math.max(1, ce - cs - 1), h);
		}

		if (ce - cs > 28) {
			const code = codeAt(records.get(i, 2));
			const text = code?.text ?? "";
			const label = slow
				? `${text}  ${duration((end - start) / capture.tps)} on PCIe`
				: text;

			ctx.fillStyle = slow ? palette.paper : palette.back;
			ctx.fillText(clipText(ctx, label, ce - cs - 10), cs + 5, y0 + h / 2);
		}
	}

	for (let c = 0; c <= columns; c++) {
		const share = Math.min(1, busy[c]);

		if (share <= 0) continue;

		ctx.fillStyle = alpha(palette.paper, 0.9 * Math.sqrt(share));
		ctx.fillRect(left + c, y0, 1, h);
		ctx.fillStyle = alpha(palette.paper, 0.55);
		ctx.fillRect(left + c, y0 + h + 1, 1, 3);
	}

	return tickPerPx;
}

function busLane(
	ctx: CanvasRenderingContext2D,
	capture: Capture,
	lane: Lane,
	x: (t: number) => number,
	t0: number,
	t1: number,
	palette: Palette,
	compact: boolean,
) {
	const cpu = lane.top + 8;
	const dram = lane.top + lane.height * 0.42;
	const rp1 = lane.top + lane.height - 8;
	const left = x(t0);
	const right = x(t1);
	const faint = alpha(palette.paper, 0.18);

	ctx.lineWidth = 1;
	ctx.strokeStyle = faint;
	ctx.setLineDash([2, 4]);
	ctx.beginPath();
	for (const y of [cpu, dram, rp1]) {
		ctx.moveTo(left, y);
		ctx.lineTo(right, y);
	}
	ctx.stroke();
	ctx.setLineDash([]);

	if (!compact) {
		ctx.fillStyle = alpha(palette.paper, 0.4);
		ctx.font = `500 10px ${MONO}`;
		ctx.textBaseline = "bottom";
		ctx.fillText("RP1 over PCIe", left + 4, rp1 - 2);
		ctx.textBaseline = "top";
		ctx.fillText("CPU", left + 4, cpu + 2);
		ctx.fillText("DRAM", left + 4, dram + 2);
	}

	const records = capture.bus[0];
	const first = Math.max(0, records.lower(t0 - 4 * capture.tps * 1e-6));
	let lastLabel = Number.NEGATIVE_INFINITY;

	ctx.font = `500 10px ${MONO}`;
	ctx.textBaseline = "middle";

	for (let i = first; i < records.count; i++) {
		const start = records.time(i);

		if (start > t1) break;

		const kind = records.get(i, 6);
		const unit = records.get(i, 8);

		if (kind === KIND.fetch) continue;

		const service = records.get(i, 1);
		const end = records.get(i, 2);
		const remote = isRp1(unit);
		const target = remote ? rp1 : unit === UNIT.dram ? dram : (dram + rp1) / 2;
		const color = remote
			? kind === KIND.posted
				? palette.yellow
				: palette.red
			: palette.blue;

		if (Math.max(service, end) < t0) continue;

		const xs = x(start);
		const xm = x(service);
		const xe = x(end);

		ctx.strokeStyle = color;
		ctx.lineWidth = remote ? 2 : 1.5;
		ctx.beginPath();
		ctx.moveTo(xs, cpu);
		ctx.lineTo(xm, target);

		if (kind === KIND.read) ctx.lineTo(xe, cpu);
		ctx.stroke();

		ctx.fillStyle = color;
		ctx.beginPath();
		ctx.arc(xm, target, remote ? 3 : 2, 0, Math.PI * 2);
		ctx.fill();

		if (remote && xm - lastLabel > 120 && xe - xs > 60) {
			const place = describe(records.get(i, 3), unit);
			const text = `${kind === KIND.read ? "read" : "write"} ${short(place)}`;

			ctx.fillStyle = palette.paper;
			ctx.textAlign = "left";
			ctx.fillText(
				clipText(ctx, text, Math.max(40, right - xm - 4)),
				xm + 6,
				(target + dram) / 2 + 4,
			);
			lastLabel = xm;
		}
	}
}

export function draw(
	ctx: CanvasRenderingContext2D,
	capture: Capture,
	view: View,
	palette: Palette,
) {
	const { width, height, ratio, perDivision, playhead, compact } = view;
	const gutter = compact ? GUTTER_COMPACT : GUTTER;
	const plot = width - gutter - 8;
	const span = perDivision * DIVISIONS * capture.tps;
	const t1 = playhead;
	const t0 = playhead - span;
	const x = (t: number) => gutter + ((t - t0) / span) * plot;
	const all = lanes(height, compact);

	ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
	ctx.fillStyle = palette.back;
	ctx.fillRect(0, 0, width, height);

	ctx.strokeStyle = alpha(palette.paper, 0.1);
	ctx.lineWidth = 1;
	ctx.beginPath();

	for (let d = 0; d <= DIVISIONS; d++) {
		const gx = Math.round(gutter + (d / DIVISIONS) * plot) + 0.5;

		ctx.moveTo(gx, 4);
		ctx.lineTo(gx, height - AXIS);
	}

	for (const lane of all.slice(1)) {
		ctx.moveTo(gutter, Math.round(lane.top) + 0.5);
		ctx.lineTo(gutter + plot, Math.round(lane.top) + 0.5);
	}

	ctx.stroke();

	ctx.save();
	ctx.beginPath();
	ctx.rect(gutter, 0, plot, height);
	ctx.clip();

	const floatColor = alpha(palette.paper, 0.22);

	for (const lane of all) {
		if (lane.id === "cores") coresLane(ctx, capture, lane, x, t0, t1, palette);
		if (lane.id === "cpu") cpuLane(ctx, capture, lane, x, t0, t1, palette);
		if (lane.id === "bus")
			busLane(ctx, capture, lane, x, t0, t1, palette, compact);
		if (lane.id === "led")
			digital(
				ctx,
				capture.pin(PIN.led),
				lane,
				x,
				t0,
				t1,
				palette.red,
				floatColor,
			);
		if (lane.id === "txd") uartLane(ctx, capture, lane, x, t0, t1, palette);
		if (lane.id === "act")
			digital(
				ctx,
				capture.pin(PIN.act),
				lane,
				x,
				t0,
				t1,
				palette.green,
				floatColor,
			);
	}

	for (const jump of capture.jumps) {
		if (jump.to < t0 || jump.to > t1) continue;

		const jx = x(jump.to);

		ctx.strokeStyle = palette.paper;
		ctx.lineWidth = 1.5;
		ctx.beginPath();

		for (let y = 6, k = 0; y < height - AXIS; y += 6, k++)
			ctx.lineTo(jx + (k % 2 ? 3 : -3), y);

		ctx.stroke();

		const gap = jump.to - jump.from;

		if (gap > 0 && jx > gutter + 40) {
			ctx.fillStyle = palette.paper;
			ctx.font = `500 10px ${MONO}`;
			ctx.textBaseline = "top";
			ctx.textAlign = "right";
			ctx.fillText(`skipped ${duration(gap / capture.tps)}`, jx - 6, 8);
			ctx.textAlign = "left";
		}
	}

	ctx.restore();

	ctx.strokeStyle = palette.yellow;
	ctx.lineWidth = 2;
	ctx.beginPath();
	ctx.moveTo(gutter + plot, 2);
	ctx.lineTo(gutter + plot, height - AXIS + 4);
	ctx.stroke();

	ctx.textBaseline = "middle";
	ctx.textAlign = "left";

	for (const lane of all) {
		const cy = lane.top + lane.height / 2;
		const sub = lane.height >= 28 ? lane.sub : "";

		ctx.fillStyle = palette.paper;
		ctx.font = `600 ${compact ? 10 : 11}px ${MONO}`;
		ctx.fillText(lane.label, 8, sub ? cy - 6 : cy);

		if (sub) {
			ctx.fillStyle = alpha(palette.paper, 0.5);
			ctx.font = `500 ${compact ? 9 : 10}px ${MONO}`;
			ctx.fillText(sub, 8, cy + 7);
		}
	}

	ctx.fillStyle = alpha(palette.paper, 0.55);
	ctx.font = `500 10px ${MONO}`;
	ctx.textBaseline = "top";

	const every = compact ? 5 : plot / DIVISIONS > 60 ? 1 : 2;

	for (let d = 0; d <= DIVISIONS; d += every) {
		const gx = gutter + (d / DIVISIONS) * plot;
		const ago = (DIVISIONS - d) * perDivision;
		const text = d === DIVISIONS ? "now" : `−${duration(ago)}`;

		ctx.textAlign = d === 0 ? "left" : d === DIVISIONS ? "right" : "center";
		ctx.fillText(text, gx, height - AXIS + 6);
	}

	ctx.textAlign = "left";
}
