import { z } from "zod";

export const KINDS = ["reply", "code", "chat", "task"] as const;
export const PARAMETER_TYPES = [
	"string",
	"number",
	"integer",
	"boolean",
] as const;
export const VERDICTS = ["approved", "edited", "denied"] as const;

const MAX_TEXT = 20000;
const MAX_CALLS = 8;

const name = z
	.string()
	.regex(
		/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/,
		"Names use letters, digits, _ . and -",
	);

export const kind = z.enum(KINDS);

export const parameter = z.object({
	type: z.enum(PARAMETER_TYPES),
	description: z.string().max(500).optional(),
});

export const toolSpec = z.object({
	name,
	description: z.string().max(1000),
	parameters: z.object({
		type: z.literal("object"),
		properties: z.record(name, parameter),
		required: z.array(name).default([]),
	}),
});

export const argumentValue = z.union([
	z.string().max(4000),
	z.number(),
	z.boolean(),
]);

export const toolCall = z.object({
	name,
	arguments: z
		.record(z.string(), argumentValue.optional())
		.transform(
			(values): Record<string, ArgumentValue> =>
				Object.fromEntries(
					Object.entries(values).filter(
						(entry): entry is [string, ArgumentValue] =>
							entry[1] !== undefined && entry[1] !== "",
					),
				),
		),
});

export const action = z.object({
	content: z.string().max(MAX_TEXT),
	toolCalls: z.array(toolCall).max(MAX_CALLS),
});

export const message = z.object({
	role: z.enum(["system", "user", "assistant", "tool"]),
	content: z.string().max(MAX_TEXT),
	author: z.string().max(80).optional(),
	toolCalls: z.array(toolCall).max(MAX_CALLS).optional(),
	toolCallId: z.string().optional(),
});

export type Kind = z.infer<typeof kind>;
export type ParameterType = (typeof PARAMETER_TYPES)[number];
export type ToolSpec = z.infer<typeof toolSpec>;
export type ArgumentValue = z.infer<typeof argumentValue>;
export type ToolCall = z.infer<typeof toolCall>;
export type Action = z.infer<typeof action>;
export type Message = z.infer<typeof message>;
export type Verdict = (typeof VERDICTS)[number];

const EXPECTED: Record<ParameterType, string> = {
	string: "text",
	number: "a number",
	integer: "a whole number",
	boolean: "yes or no",
};

function fits(type: ParameterType, value: ArgumentValue): boolean {
	switch (type) {
		case "string":
			return typeof value === "string";
		case "boolean":
			return typeof value === "boolean";
		case "number":
			return typeof value === "number" && Number.isFinite(value);
		case "integer":
			return typeof value === "number" && Number.isInteger(value);
	}
}

export function callIssues(call: ToolCall, tools: ToolSpec[]): string[] {
	const tool = tools.find((t) => t.name === call.name);

	if (!tool) return [`${call.name} is not one of the task's tools`];

	const { properties, required } = tool.parameters;
	const issues: string[] = [];

	for (const key of required) {
		const value = call.arguments[key];

		if (value === undefined || value === "")
			issues.push(`${call.name} needs ${key}`);
	}

	for (const [key, value] of Object.entries(call.arguments)) {
		const spec = properties[key];

		if (!spec) issues.push(`${call.name} has no parameter ${key}`);
		else if (!fits(spec.type, value))
			issues.push(`${key} must be ${EXPECTED[spec.type]}`);
	}

	return issues;
}

export function actionFor(tools: ToolSpec[]) {
	return action.superRefine((value, ctx) => {
		if (!value.content.trim() && value.toolCalls.length === 0)
			ctx.addIssue({
				code: "custom",
				message: "Write an answer or call a tool",
				path: ["content"],
			});

		value.toolCalls.forEach((call, index) => {
			for (const issue of callIssues(call, tools))
				ctx.addIssue({
					code: "custom",
					message: issue,
					path: ["toolCalls", index],
				});
		});
	});
}

export const proposal = z
	.object({
		id: z.uuid(),
		kind,
		title: z.string().trim().min(1).max(200),
		context: z.array(message).min(1).max(20),
		tools: z.array(toolSpec).max(12),
		draft: action,
		model: z.string().min(1).max(64),
		createdAt: z.iso.datetime({ offset: true }),
	})
	.superRefine((value, ctx) => {
		const checked = actionFor(value.tools).safeParse(value.draft);

		if (!checked.success)
			for (const issue of checked.error.issues)
				ctx.addIssue({
					code: "custom",
					message: issue.message,
					path: ["draft", ...issue.path],
				});
	});

export type Proposal = z.infer<typeof proposal>;

export const note = z.string().trim().max(2000);

export const VERDICT_INPUTS = ["accept", "deny"] as const;

export function decisionFor(tools: ToolSpec[]) {
	const final = actionFor(tools);

	return z
		.object({
			verdict: z.enum(VERDICT_INPUTS),
			final: action,
			note,
			public: z.boolean(),
		})
		.superRefine((value, ctx) => {
			if (value.verdict === "accept") {
				const checked = final.safeParse(value.final);

				if (!checked.success)
					for (const issue of checked.error.issues)
						ctx.addIssue({
							code: "custom",
							message: issue.message,
							path: ["final", ...issue.path],
						});

				return;
			}

			if (!value.note)
				ctx.addIssue({
					code: "custom",
					message: "Say what was wrong, so the next draft can learn it",
					path: ["note"],
				});

			if (value.public)
				ctx.addIssue({
					code: "custom",
					message: "A denied draft stays private",
					path: ["public"],
				});
		});
}

export type Decision = z.infer<ReturnType<typeof decisionFor>>;

export function validVote(context: Message[], decision: Decision) {
	return (
		!decision.public &&
		(decision.verdict === "deny" ||
			(decision.final.toolCalls.length === 0 &&
				context.some(
					(m) => m.role === "assistant" && m.content === decision.final.content,
				)))
	);
}

export function sameAction(a: Action, b: Action): boolean {
	return JSON.stringify(normal(a)) === JSON.stringify(normal(b));
}

function normal(value: Action): Action {
	return {
		content: value.content.trim(),
		toolCalls: value.toolCalls.map((call) => ({
			name: call.name,
			arguments: Object.fromEntries(
				Object.entries(call.arguments).sort(([a], [b]) =>
					a < b ? -1 : a > b ? 1 : 0,
				),
			),
		})),
	};
}

export function verdictOf(decision: Decision, draft: Action): Verdict {
	if (decision.verdict === "deny") return "denied";

	return sameAction(decision.final, draft) ? "approved" : "edited";
}

export const proposals = z.object({
	items: z.array(proposal).min(1).max(50),
});

export const settled = z.object({
	id: z.uuid(),
	verdict: z.enum(VERDICTS),
	final: action.nullable(),
	note: z.string(),
	public: z.boolean(),
	decidedAt: z.iso.datetime({ offset: true }),
});

export type Settled = z.infer<typeof settled>;

export const acknowledged = z.object({
	ids: z.array(z.uuid()).min(1).max(200),
});

const count = z.number().int().nonnegative();

export const run = z.object({
	id: z.string().min(1).max(64),
	at: z.iso.datetime({ offset: true }),
	passed: z.boolean(),
	promoted: z.boolean(),
	gain: z.number(),
	validLoss: z.number(),
	servingLoss: z.number(),
	drift: z.record(z.string().max(32), z.number()),
	examples: count,
	reasons: z.array(z.string().max(300)).max(10),
});

export const day = z.object({
	date: z.iso.date(),
	approved: count,
	edited: count,
	denied: count,
	editDistance: z.number().min(0).max(1).nullable(),
});

const totals = z.object({
	proposed: count,
	approved: count,
	edited: count,
	denied: count,
});

const version = z.enum(["base", "serving", "candidate"]);

export const status = z.object({
	updatedAt: z.iso.datetime({ offset: true }),
	base: z.string().min(1).max(80),
	serving: z.string().max(64).nullable(),
	training: z
		.object({
			phase: z.string().max(40),
			step: count,
			iters: count,
		})
		.nullable(),
	totals,
	kinds: z.partialRecord(kind, totals).optional(),
	practice: totals.nullish(),
	lessons: z
		.array(z.object({ date: z.iso.date(), text: z.string().min(1).max(300) }))
		.max(12)
		.optional(),
	votes: z
		.array(
			z.object({
				date: z.iso.date(),
				options: z.array(version).min(2).max(3),
				choice: version.or(z.literal("neither")),
			}),
		)
		.max(104)
		.optional(),
	series: z
		.object({
			title: z.string().min(1).max(120),
			cue: z.string().min(1).max(400),
		})
		.nullish(),
	days: z.array(day).max(400),
	runs: z.array(run).max(200),
});

export type Run = z.infer<typeof run>;
export type Day = z.infer<typeof day>;
export type Status = z.infer<typeof status>;

export const showcaseItem = z.object({
	id: z.uuid(),
	kind,
	title: z.string(),
	context: z.array(message),
	draft: action,
	final: action,
	verdict: z.enum(["approved", "edited"]),
	model: z.string(),
	decidedAt: z.iso.datetime({ offset: true }),
});

export type ShowcaseItem = z.infer<typeof showcaseItem>;

export const SHOWCASE_PAGE = 6;

export const showcasePage = z.object({
	items: z.array(showcaseItem).max(50),
	page: z.number().int().min(1),
	pages: z.number().int().min(1),
	total: count,
});

export type ShowcasePage = z.infer<typeof showcasePage>;

export function pageCount(total: number, size: number): number {
	return Math.max(1, Math.ceil(total / size));
}

export const publicView = z.object({
	status: status.nullable(),
	showcase: showcasePage,
	history: z.array(showcaseItem).max(16).optional(),
});

export type PublicView = z.infer<typeof publicView>;
