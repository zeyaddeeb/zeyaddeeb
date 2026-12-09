import { ALL_BANDS, TOTAL } from "./facts";
import { grouped } from "./keys";
import type { Judged, Ran } from "./protocol";
import { LIST_DIGITS } from "./protocol";
import { type Reading, symbol } from "./reading";

export type Tone = "idle" | "typing" | "no" | "yes" | "open";

export interface Said {
	tone: Tone;
	head: string;
	detail: string;
}

const HINTS = {
	start: "D starts a line.",
	state: "Each A counts up the state it is in.",
	read: "Each C counts up the symbol it reads.",
	print: "Each C counts up the symbol it prints, then L, R or N moves.",
	step: "D, then the state it goes to.",
	next: "Each A counts up the next state. ; ends the line.",
} as const;

function place(judged: Ran, length: number) {
	if (judged.below !== null) {
		return `Row ${grouped(Number(judged.below) + 1)} of Turing’s list.`;
	}
	const band = ALL_BANDS.find((b) => b.length === length);
	if (length > LIST_DIGITS && band) {
		return `On the list in rows ${grouped(band.first)} to ${grouped(band.last)}, past the ${grouped(TOTAL)} this page holds.`;
	}
	return `On the list, past the ${grouped(TOTAL)} rows this page holds.`;
}

function every(period: number) {
	return period === 1 ? "every step" : `every ${grouped(period)} steps`;
}

function why(judged: Ran) {
	const p = judged.proof;
	if (!p) return "";
	if (p.kind === "cycle") {
		return `From step ${grouped(p.start)} it repeats ${every(p.period)}.`;
	}
	if (p.kind === "shift") {
		return `From step ${grouped(p.start)} it repeats ${every(p.period)}, shifted ${p.side === "R" ? "right" : "left"}.`;
	}
	if (p.kind === "closed") {
		return `Every ${p.width}-cell view of its tape leads to another, and figures keep coming.`;
	}
	return "";
}

export function say(reading: Reading, judged: Judged | null): Said {
	if (reading.digits === "") {
		return { tone: "idle", head: "Blank sheet", detail: HINTS.start };
	}

	if (reading.partial) {
		return {
			tone: "typing",
			head: `Line ${reading.lines.length + 1}`,
			detail: HINTS[reading.partial.part],
		};
	}

	if (reading.clash) {
		const [a, b] = reading.clash;
		const line = reading.lines[b];
		return {
			tone: "no",
			head: "Not a machine",
			detail: `Lines ${a + 1} and ${b + 1} both say what q${line.state} does reading ${symbol(line.read)}.`,
		};
	}

	if (!judged) return { tone: "typing", head: "Running", detail: "" };

	switch (judged.verdict) {
		case "clash":
		case "malformed":
			return { tone: "no", head: "Not a machine", detail: "" };
		case "stuck": {
			const p = judged.proof;
			return {
				tone: "no",
				head: "Circular",
				detail:
					p?.kind === "stuck"
						? `It halts at step ${grouped(p.time)}: no line for q${p.state} reading ${symbol(p.read)}.`
						: "It halts.",
			};
		}
		case "silent":
			return {
				tone: "no",
				head: "Circular",
				detail: "It runs forever but its figures run out.",
			};
		case "unknown":
			return {
				tone: "open",
				head: "Undecided",
				detail: "No proof either way. The list is not known past here.",
			};
		case "satisfactory":
			return {
				tone: "yes",
				head: "Circle-free",
				detail: `${place(judged, reading.digits.length)} ${why(judged)}`.trim(),
			};
	}
}
