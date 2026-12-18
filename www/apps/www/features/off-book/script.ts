import type {
	Action,
	ArgumentValue,
	Day,
	Kind,
	ShowcaseItem,
	Status,
	ToolCall,
} from "@zeyaddeeb/understudy";
import { marks, type Run, type Tally, tally } from "./marks";

export interface Page {
	id: string;
	kind: Kind;
	title: string;
	direction: string | null;
	speaker: string;
	cue: string;
	thread: string[];
	original: string;
	revision: string;
	runs: Run[];
	tally: Tally;
	verdict: ShowcaseItem["verdict"];
	model: string;
	decidedAt: string;
}

const SPEAKER: Record<Kind, string> = {
	reply: "A colleague",
	code: "Someone",
	chat: "A friend",
	task: "Someone",
};

function argument(value: ArgumentValue): string {
	return typeof value === "string" ? JSON.stringify(value) : String(value);
}

export function callLine(call: ToolCall): string {
	const args = Object.entries(call.arguments)
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([key, value]) => `${key}: ${argument(value)}`)
		.join(", ");

	return `${call.name}(${args})`;
}

export function lineOf(action: Action): string {
	return [action.content.trim(), ...action.toolCalls.map(callLine)]
		.filter(Boolean)
		.join("\n\n");
}

export function pageOf(item: ShowcaseItem): Page {
	const direction =
		item.context.find((m) => m.role === "system")?.content.trim() || null;
	const asked = item.context.filter((m) => m.role === "user").at(-1);
	const runs = marks(lineOf(item.draft), lineOf(item.final));

	return {
		id: item.id,
		kind: item.kind,
		title: item.title,
		direction,
		speaker: asked?.author?.trim() || SPEAKER[item.kind],
		cue: asked?.content.trim() ?? "",
		thread: item.context
			.filter((m) => m.role !== "system" && m !== asked)
			.map(
				(m) =>
					(m.role === "tool"
						? "Result · "
						: m.role === "user"
							? "Them · "
							: "Earlier · ") +
					lineOf({ content: m.content, toolCalls: m.toolCalls ?? [] }),
			),
		original: lineOf(item.draft),
		revision: lineOf(item.final),
		runs,
		tally: tally(runs),
		verdict: item.verdict,
		model: item.model,
		decidedAt: item.decidedAt,
	};
}

export interface Night extends Day {
	decided: number;
}

export function nights(days: Day[], count: number): Night[] {
	return days.slice(-count).map((day) => ({
		...day,
		decided: day.approved + day.edited + day.denied,
	}));
}

export function inkTrend(
	days: Day[],
): { first: Day; last: Day; change: number } | null {
	const inked = days.filter((d) => d.editDistance !== null);

	if (inked.length < 2) return null;

	const first = inked[0];
	const last = inked[inked.length - 1];

	return {
		first,
		last,
		change: (last.editDistance ?? 0) - (first.editDistance ?? 0),
	};
}

export function score(
	votes: NonNullable<Status["votes"]>,
	name: "base" | "serving" | "candidate",
) {
	const rounds = votes.filter((v) => v.options.includes(name));
	const wins = rounds.filter((v) => v.choice === name).length;
	return { total: rounds.length, wins };
}

export function pickQuiz(
	leaves: Page[],
	activeId: string | null,
): Page | undefined {
	const candidates = leaves.filter(
		(p) =>
			p.verdict === "edited" && p.original !== p.revision && !p.thread.length,
	);
	return candidates.find((p) => p.id !== activeId) ?? candidates[0];
}
