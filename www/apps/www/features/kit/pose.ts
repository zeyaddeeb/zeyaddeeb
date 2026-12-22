export interface Pose {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface Line {
	left: number;
	top: number;
	w: number;
	h: number;
	size: number;
}

export type Leg = "whole" | "second";

export interface Track {
	from: number;
	to: number;
	leg: Leg;
}

export const EASE = [0.7, 0, 0.2, 1] as const;

const easing = `cubic-bezier(${EASE.join(", ")})`;
const SWING = 24;
const SLIGHT = 0.1;

const px = (value: number) => `${value.toFixed(3)}px`;

const at = (dx: number, dy: number, sx = 1, sy = 1) =>
	`translate(${px(dx)}, ${px(dy)}) scale(${sx.toFixed(5)}, ${sy.toFixed(5)})`;

export function curve(x1: number, y1: number, x2: number, y2: number) {
	const bezier = (a: number, b: number, t: number) =>
		3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;

	return (x: number) => {
		let low = 0;
		let high = 1;

		for (let i = 0; i < 24; i++) {
			const mid = (low + high) / 2;

			if (bezier(x1, x2, mid) < x) low = mid;
			else high = mid;
		}

		return bezier(y1, y2, (low + high) / 2);
	};
}

const ease = curve(...EASE);

export const progress = (t: number, leg: Leg = "whole") =>
	ease(leg === "whole" ? t : Math.max(0, t * 2 - 1));

export function legOf(across: number, down: number): Leg {
	const [least, most] = [Math.abs(across), Math.abs(down)].sort(
		(a, b) => a - b,
	) as [number, number];

	return least > most * SLIGHT ? "second" : "whole";
}

const eased = (transforms: string[]): Keyframe[] =>
	transforms.map((transform) => ({ transform, easing }));

export function straight(from: Pose, to: Pose) {
	return eased([
		at(from.x - to.x, from.y - to.y, from.w / to.w, from.h / to.h),
		at(0, 0),
	]);
}

export const planeLeg = (from: Pose, to: Pose) =>
	legOf(
		Math.abs(from.x - to.x) + Math.abs(from.w - to.w) / 2,
		Math.abs(from.y - to.y) + Math.abs(from.h - to.h) / 2,
	);

export function plane(from: Pose, to: Pose) {
	if (planeLeg(from, to) === "whole") return straight(from, to);

	const dy = from.y - to.y;
	const sy = from.h / to.h;

	return eased([
		at(from.x - to.x, dy, from.w / to.w, sy),
		at(0, dy, 1, sy),
		at(0, 0),
	]);
}

export function swing(from: Pose, to: Pose): Keyframe[] {
	const dx = from.x - to.x;
	const dy = from.y - to.y;
	const upright = Math.abs(dy) > Math.abs(dx);

	return Array.from({ length: SWING + 1 }, (_, i) => {
		const t = ease(i / SWING);
		const lead = 1 - Math.sin((t * Math.PI) / 2);
		const trail = Math.cos((t * Math.PI) / 2);

		return {
			transform: at(
				dx * (upright ? trail : lead),
				dy * (upright ? lead : trail),
				1 + (from.w / to.w - 1) * (1 - t),
				1 + (from.h / to.h - 1) * (1 - t),
			),
		};
	});
}

export function rescale(from: Line, to: Line) {
	const alike = Math.abs(from.w / from.h / (to.w / to.h) - 1) < 0.15;

	return {
		dx: from.left - to.left,
		dy: from.top - to.top,
		scale: alike ? from.w / to.w : from.size / to.size,
	};
}

export function line(from: Line, to: Line) {
	const { dx, dy, scale } = rescale(from, to);
	const half = (scale + 1) / 2;

	return eased([
		at(dx, dy, scale, scale),
		...(legOf(dx, dy) === "second" ? [at(0, dy, half, half)] : []),
		at(0, 0),
	]);
}

const along = ({ from, to, leg }: Track, t: number) =>
	from + (to - from) * progress(t, leg);

export function leaving(edge: Track, point: Track) {
	const inside = (t: number) => along(point, t) > along(edge, t);

	if (!inside(0) || inside(1)) return null;

	let low = 0;
	let high = 1;

	for (let i = 0; i < 24; i++) {
		const mid = (low + high) / 2;

		if (inside(mid)) low = mid;
		else high = mid;
	}

	return (low + high) / 2;
}
