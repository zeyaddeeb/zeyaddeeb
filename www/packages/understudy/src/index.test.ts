import { describe, expect, it } from "vitest";
import {
	type Action,
	actionFor,
	callIssues,
	decisionFor,
	proposal,
	sameAction,
	status,
	type ToolSpec,
	validVote,
	verdictOf,
} from "./index";

const tools: ToolSpec[] = [
	{
		name: "read_file",
		description: "Read a file of the project.",
		parameters: {
			type: "object",
			properties: {
				path: { type: "string" },
				lines: { type: "integer" },
			},
			required: ["path"],
		},
	},
];

const draft: Action = {
	content: "Let me look.",
	toolCalls: [{ name: "read_file", arguments: { path: "notes.md" } }],
};

const item = {
	id: "2f7c6c2e-5a3b-4f63-9f8e-0d6b8f2b9a11",
	kind: "task",
	title: "Find the TODOs",
	context: [{ role: "user", content: "what is left in notes.md?" }],
	tools,
	draft,
	model: "base",
	createdAt: "2026-12-16T20:00:00Z",
};

describe("private reviews", () => {
	it("accepts only an offered choice and keeps votes private", () => {
		const answers = [
			{ role: "assistant" as const, content: "Pick this", author: "B" },
		];
		const vote = {
			verdict: "accept" as const,
			final: { content: "Pick this", toolCalls: [] },
			note: "",
			public: false,
		};
		expect(validVote(answers, vote)).toBe(true);
		expect(validVote(answers, { ...vote, public: true })).toBe(false);
		expect(validVote(answers, { ...vote, final: draft })).toBe(false);
		expect(validVote(answers, { ...vote, verdict: "deny" })).toBe(true);
	});
	it("preserves simulated calls and result IDs", () => {
		const context = [
			...item.context,
			{ role: "assistant", content: "Reading", toolCalls: draft.toolCalls },
			{ role: "tool", content: "ok", toolCallId: "step_1_0" },
		];
		expect(proposal.parse({ ...item, context }).context).toEqual(context);
	});
	it("accepts old reports and only exposes the public lesson fields", () => {
		const old = {
			updatedAt: item.createdAt,
			base: "base",
			serving: null,
			training: null,
			totals: { proposed: 0, denied: 0, edited: 0, approved: 0 },
			days: [],
			runs: [],
		};
		expect(status.parse(old)).toEqual(old);
		const lesson = { date: "2026-12-16", text: "Keep it short." };
		const report = status.parse({
			...old,
			lessons: [{ ...lesson, note: "private" }],
			facts: ["private"],
			series: { title: "Friday", cue: "Ship today?" },
			votes: [
				{ date: lesson.date, options: ["serving", "base"], choice: "base" },
			],
		});
		expect(report.lessons).toEqual([lesson]);
		expect(report.series).toEqual({ title: "Friday", cue: "Ship today?" });
		expect(status.parse({ ...old, series: null }).series).toBeNull();
		expect(JSON.stringify(report)).not.toContain("private");
	});
});

describe("tool calls", () => {
	it("accepts a call that fits the tool", () => {
		expect(callIssues(draft.toolCalls[0], tools)).toEqual([]);
	});

	it("names every way a call can miss", () => {
		expect(
			callIssues(
				{ name: "read_file", arguments: { lines: 2.5, mode: "x" } },
				tools,
			),
		).toEqual([
			"read_file needs path",
			"lines must be a whole number",
			"read_file has no parameter mode",
		]);
		expect(callIssues({ name: "rm", arguments: {} }, tools)).toEqual([
			"rm is not one of the task's tools",
		]);
	});

	it("needs text or a call", () => {
		const empty = actionFor(tools).safeParse({ content: " ", toolCalls: [] });
		expect(empty.success).toBe(false);
	});
});

describe("proposals", () => {
	it("parses a task with tools", () => {
		expect(proposal.parse(item).draft).toEqual(draft);
	});

	it("refuses a draft that calls a tool it was not given", () => {
		const bad = {
			...item,
			draft: { content: "", toolCalls: [{ name: "run", arguments: {} }] },
		};
		const parsed = proposal.safeParse(bad);
		expect(parsed.success).toBe(false);
		expect(parsed.error?.issues[0]?.path).toEqual(["draft", "toolCalls", 0]);
	});
});

describe("decisions", () => {
	const decision = decisionFor(tools);

	it("tells an approval from an edit by comparing with the draft", () => {
		const same = decision.parse({
			verdict: "accept",
			final: {
				content: " Let me look. ",
				toolCalls: [{ name: "read_file", arguments: { path: "notes.md" } }],
			},
			note: "",
			public: true,
		});
		expect(verdictOf(same, draft)).toBe("approved");

		const edited = decision.parse({
			verdict: "accept",
			final: {
				content: "",
				toolCalls: [
					{ name: "read_file", arguments: { path: "notes.md", lines: 40 } },
				],
			},
			note: "",
			public: false,
		});
		expect(verdictOf(edited, draft)).toBe("edited");
	});

	it("ignores argument order", () => {
		expect(
			sameAction(
				{
					content: "",
					toolCalls: [{ name: "a", arguments: { x: 1, y: 2 } }],
				},
				{
					content: "",
					toolCalls: [{ name: "a", arguments: { y: 2, x: 1 } }],
				},
			),
		).toBe(true);
	});

	it("asks why on a denial and keeps it private", () => {
		const kept = { content: "", toolCalls: [] };
		expect(
			decision.safeParse({
				verdict: "deny",
				final: kept,
				note: "",
				public: false,
			}).error?.issues[0]?.path,
		).toEqual(["note"]);
		expect(
			decision.safeParse({
				verdict: "deny",
				final: kept,
				note: "too formal",
				public: true,
			}).error?.issues[0]?.path,
		).toEqual(["public"]);
		const denied = decision.parse({
			verdict: "deny",
			note: "too formal",
			public: false,
			final: { content: "", toolCalls: [{ name: "nope", arguments: {} }] },
		});
		expect(verdictOf(denied, draft)).toBe("denied");
	});

	it("drops arguments left empty", () => {
		const parsed = decision.parse({
			verdict: "accept",
			final: {
				content: "Let me look.",
				toolCalls: [
					{
						name: "read_file",
						arguments: { path: "notes.md", lines: "", depth: undefined },
					},
				],
			},
			note: "",
			public: false,
		});
		expect(parsed.final.toolCalls[0]?.arguments).toEqual({ path: "notes.md" });
		expect(verdictOf(parsed, draft)).toBe("approved");
	});

	it("checks edited calls against the tools", () => {
		const parsed = decision.safeParse({
			verdict: "accept",
			final: { content: "", toolCalls: [{ name: "read_file", arguments: {} }] },
			note: "",
			public: false,
		});
		expect(parsed.success).toBe(false);
	});
});
