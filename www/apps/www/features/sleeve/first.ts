import { unshade } from "./fold";
import type { Groove } from "./groove";
import { bands, LEAK, LENGTH, RATE, TAU } from "./groove-data";

export type Light = (across: number, down: number) => number;

export interface Stretch {
	from: number;
	raw: Float32Array<ArrayBuffer>;
	clean: Float32Array<ArrayBuffer>;
}

export const SKY = "/no-sleeve/sky.webp";

const PLATE = { left: -252, right: 262, top: 26, bottom: 338 };
const FRAME = { left: -260, right: 270, from: -333, to: 339 };
const BEEP = { from: -286, to: -265, hertz: 1951, level: 0.1 };
const PULSE = { at: 372, long: 18, short: 8, level: 0.115 };
const BORDER = { top: 22, bottom: 343, level: 0.06 };
const TAIL = 8;
const RING = { reach: 152, wide: 2.2 };
const DARK = 0.068;
const LIGHT = -0.07;

const { anchor, fold } = bands[1];

const leak = Math.exp(-1 / (LEAK * RATE));
const gain = 1 / (TAU * RATE);

const smooth = (value: number) => Math.min(1, Math.max(0, value));

export const ring: Light = (across, down) => {
	const x = (across - 0.5) * (PLATE.right - PLATE.left);
	const y = ((down - 0.5) * (PLATE.right - PLATE.left)) / 1.5;

	return smooth(Math.abs(Math.hypot(x, y) - RING.reach) - RING.wide);
};

export const photo =
	({ data, width, height }: Pick<ImageData, "data" | "width" | "height">) =>
	(across: number, down: number) => {
		const x = smooth(across) * (width - 1);
		const y = smooth(down) * (height - 1);
		const left = Math.min(width - 2, Math.floor(x));
		const top = Math.min(height - 2, Math.floor(y));
		const at = (top * width + left) * 4;
		const part = x - left;
		const upper = data[at] * (1 - part) + data[at + 4] * part;
		const lower =
			data[at + width * 4] * (1 - part) + data[at + width * 4 + 4] * part;

		return (upper + (lower - upper) * (y - top)) / 255;
	};

export async function loadSky(signal: AbortSignal): Promise<Light> {
	const reply = await fetch(SKY, { signal });

	if (!reply.ok) throw new Error(`Sky: ${reply.status}`);

	const image = await createImageBitmap(await reply.blob());
	const { width, height } = image;
	const context = new OffscreenCanvas(width, height).getContext("2d");

	if (!context) throw new Error("Sky: no canvas");

	context.drawImage(image, 0, 0);
	image.close();

	return photo(context.getImageData(0, 0, width, height));
}

export function shade(clean: Float32Array, carried: number) {
	const raw = new Float32Array(clean.length);
	let sum = carried;

	for (let i = 0; i < clean.length; i++) {
		raw[i] = (clean[i] - sum * leak) / (1 + gain);
		sum = sum * leak + raw[i] * gain;
	}

	return raw;
}

export function stretchOf({ raw, clean }: Groove): Stretch {
	const from = Math.floor(anchor + PLATE.left * fold);
	const to = Math.ceil(anchor + (PLATE.right + TAIL) * fold);

	return { from, raw: raw.slice(from, to), clean: clean.slice(from, to) };
}

export function engrave(groove: Groove, light: Light): Stretch {
	const { from, clean } = stretchOf(groove);
	const { left, right, top, bottom } = PLATE;

	for (let row = left; row < right; row++) {
		const start = anchor + row * fold - from;
		const across = (row - left + 0.5) / (right - left);

		for (let s = top; s < bottom; s++) {
			const at = Math.round(start + s);
			const down = (at - start - top) / (bottom - top);

			clean[at] = DARK + (LIGHT - DARK) * light(across, down);
		}
	}

	return {
		from,
		clean,
		raw: shade(clean, groove.clean[from - 1] - groove.raw[from - 1]),
	};
}

export function blank(): Groove {
	const clean = new Float32Array(LENGTH);

	for (let row = FRAME.from; row < FRAME.to; row++) {
		const start = Math.round(anchor + row * fold);
		const framed = row >= FRAME.left && row < FRAME.right;
		const beeping = row >= BEEP.from && row < BEEP.to;

		if (framed)
			for (let s = 0; s < fold; s++)
				if (s < BORDER.top || s >= BORDER.bottom)
					clean[start + s] = BORDER.level;

		if (beeping)
			for (let s = 0; s < fold; s++)
				clean[start + s] =
					BEEP.level *
					Math.sin((2 * Math.PI * BEEP.hertz * (start + s)) / RATE);

		const wide = row % 2 ? PULSE.long : PULSE.short;

		for (let s = 0; s < wide; s++) clean[start + PULSE.at + s] += PULSE.level;
	}

	const groove = { clean, raw: shade(clean, 0) };
	const { from, raw, clean: drawn } = engrave(groove, ring);

	groove.raw.set(raw, from);
	groove.clean.set(drawn, from);

	return { raw: groove.raw, clean: unshade(groove.raw) };
}
