import { FACE_NAMES } from "./colors";
import type { Reduction } from "./penrose";
import { BODIES, SWING, swing, TICKS, type View } from "./universe";

export type Mode = "wheeler" | "penrose";

export type Segment =
	string | { chip: number; text: string } | { power: number };

export const NAMES = BODIES.map(
	(b) => b.part.charAt(0).toUpperCase() + b.part.slice(1),
);

export const direction = (phase: number) =>
	Math.cos((2 * Math.PI * phase) / SWING) > 0 ? "right" : "left";

export function detail(j: number, reading: number) {
	const body = BODIES[j];
	if (body.part === "candle") return `wax at mark ${reading + 1} of ${TICKS}`;
	if (body.part === "pendulum") {
		const phases = body.readings[reading];
		const x = swing(phases[0]);
		if (phases.length === 1)
			return `bob at the ${x > 0 ? "right" : "left"} end`;
		if (Math.abs(x) < 0.02) return "bob at the bottom";
		return `bob ${Math.round(Math.abs(x) * 100)}% ${x < 0 ? "left" : "right"}`;
	}
	if (body.part === "top") return `${FACE_NAMES[reading]} face up`;
	return "its only state";
}

export function seconds(s: number): Segment[] {
	const power = Math.floor(Math.log10(s));
	const mantissa = s / 10 ** power;
	const shown = mantissa.toFixed(1);
	return shown === "10.0"
		? ["1.0 × 10", { power: power + 1 }, " s"]
		: [`${shown} × 10`, { power }, " s"];
}

export function sentence(
	mode: Mode,
	clock: number | null,
	reading: number,
	view: View,
	reduction: Reduction | null,
	now: number | null,
): Segment[] {
	const part = clock === null ? null : BODIES[clock].part;
	const count = Math.round(view.moments);

	if (mode === "penrose") {
		if (!reduction || now === null)
			return [
				"Nothing to reduce: the candle already fixes one moment, so gravity has no choice to make.",
			];
		return [
			`Gravity kept moment ${now + 1} of the ${count} at once, within `,
			...seconds(reduction.seconds),
			" by Penrose’s estimate.",
		];
	}

	if (part === null)
		return [
			`No clock yet, so nothing tells the moments apart: all ${TICKS} at once, superposed.`,
		];
	if (part === "stone")
		return [
			`A stone has one state, so it tells no time: all ${TICKS} moments, superposed.`,
		];
	if (part === "candle")
		return [
			"The candle never repeats a height, so the rest of the room sits in one moment.",
		];
	if (part === "top")
		return [
			`Six faces cannot tell ${TICKS} moments apart: about ${count} are superposed, and the edges ring.`,
		];

	const phases = BODIES[clock ?? 0].readings[reading];
	if (phases.length === 1)
		return [
			"At the end of a swing it has no direction. First swing or second: both at once.",
		];
	return [
		{ chip: 0, text: `Swinging ${direction(phases[0])}` },
		" or ",
		{ chip: 1, text: direction(phases[1]) },
		": one or the other. First swing or second: both at once.",
	];
}

export function unit(mode: Mode, view: View) {
	if (mode === "penrose") return "moment";
	return Math.round(view.moments) === 1 ? "moment" : "moments at once";
}
