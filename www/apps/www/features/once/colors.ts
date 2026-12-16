export type Rgb = [number, number, number];

export interface Palette {
	paper: Rgb;
	red: Rgb;
	yellow: Rgb;
	blue: Rgb;
	charcoal: Rgb;
	faces: Rgb[];
}

export const FACE_NAMES = [
	"red",
	"orange",
	"yellow",
	"green",
	"blue",
	"violet",
];

const toLinear = (c: number) => {
	const x = c / 255;
	return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};

const fromLinear = (x: number) => {
	const c = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
	return Math.round(Math.min(1, Math.max(0, c)) * 255);
};

const linear = (rgb: Rgb): Rgb => [
	toLinear(rgb[0]),
	toLinear(rgb[1]),
	toLinear(rgb[2]),
];

const srgb = (lin: Rgb): Rgb => [
	fromLinear(lin[0]),
	fromLinear(lin[1]),
	fromLinear(lin[2]),
];

const oklab = (rgb: Rgb): Rgb => {
	const [r, g, b] = linear(rgb);
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	];
};

const fromOklab = ([L, a, b]: Rgb): Rgb => {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return srgb([
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	]);
};

const TURN = 2 * Math.PI;

export const between = (a: Rgb, b: Rgb): Rgb => {
	const x = oklab(a);
	const y = oklab(b);
	const from = Math.atan2(x[2], x[1]);
	const sweep = (((Math.atan2(y[2], y[1]) - from) % TURN) + TURN) % TURN;
	const hue = from + sweep / 2;
	const chroma = (Math.hypot(x[1], x[2]) + Math.hypot(y[1], y[2])) / 2;
	return fromOklab([
		(x[0] + y[0]) / 2,
		chroma * Math.cos(hue),
		chroma * Math.sin(hue),
	]);
};

export const css = (rgb: Rgb) => `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]})`;

const parse = (value: string, fallback: Rgb): Rgb => {
	const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
	if (hex) {
		const n = Number.parseInt(hex[1], 16);
		return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
	}
	const rgb = value.match(/rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/);
	if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
	return fallback;
};

export function readPalette(el: Element): Palette {
	const style = getComputedStyle(el);
	const get = (name: string, fallback: Rgb) =>
		parse(style.getPropertyValue(name), fallback);
	const paper = get("--paper", [245, 242, 233]);
	const red = get("--red", [232, 48, 37]);
	const yellow = get("--yellow", [255, 188, 0]);
	const blue = get("--blue", [0, 137, 200]);
	const charcoal = get("--charcoal", [22, 22, 21]);
	return {
		paper,
		red,
		yellow,
		blue,
		charcoal,
		faces: [
			red,
			between(red, yellow),
			yellow,
			between(yellow, blue),
			blue,
			between(blue, red),
		],
	};
}
