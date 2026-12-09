import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { RawPass, RawRecording } from "../features/threads/raw";
import { type LoomRequest, REQUESTS } from "../features/threads/requests";

type Job = Omit<LoomRequest, "id"> & { id: LoomRequest["id"] | "probe" };

const { values } = parseArgs({
	options: {
		url: { type: "string" },
		source: { type: "string" },
		out: { type: "string" },
		from: { type: "string" },
		only: { type: "string" },
		attempts: { type: "string", default: "4" },
		probes: { type: "string", default: "0" },
		repeat: { type: "string", default: "1" },
	},
});

const base = (values.url ?? "").replace(/\/$/, "");
const source = values.source ?? "";
const out = values.out ?? "";

if (!base || !source || !out) {
	throw new Error(
		"usage: threads-record.ts --url URL --source NAME --out FILE [--from FILE] [--only id,id]",
	);
}

const chosen = values.only ? new Set(values.only.split(",")) : null;
const attempts = Number(values.attempts);

interface Chunk {
	content?: string;
	tokens?: number[];
	stop?: boolean;
	timings?: {
		prompt_n?: number;
		prompt_ms?: number;
		predicted_n?: number;
		predicted_ms?: number;
		draft_n?: number;
		draft_n_accepted?: number;
	};
}

async function post(path: string, body: unknown) {
	for (let attempt = 1; ; attempt++) {
		const response = await fetch(`${base}${path}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		if (response.ok) return response;
		const text = await response.text();
		if (response.status !== 429 || attempt >= attempts) {
			throw new Error(`${path}: HTTP ${response.status} ${text.slice(0, 200)}`);
		}
		await sleep(15_000 * attempt);
	}
}

async function template(request: Job) {
	const response = await post("/apply-template", {
		messages: [{ role: "user", content: request.ask }],
		chat_template_kwargs: { enable_thinking: request.think },
	});
	const { prompt } = (await response.json()) as { prompt: string };
	return prompt;
}

function grammar(text: string) {
	const escaped = [...text]
		.map((char) => {
			if (char === "\\") return "\\\\";
			if (char === '"') return '\\"';
			if (char === "\n") return "\\n";
			if (char === "\r") return "\\r";
			if (char === "\t") return "\\t";
			return char;
		})
		.join("");
	return `root ::= "${escaped}"`;
}

async function* chunks(response: Response) {
	const reader = response.body?.getReader();
	if (!reader) throw new Error("no body");
	const decoder = new TextDecoder();
	let buffer = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });
		let end = buffer.indexOf("\n");
		while (end >= 0) {
			const line = buffer.slice(0, end).trim();
			buffer = buffer.slice(end + 1);
			if (line.startsWith("data: ")) {
				const payload = line.slice(6);
				if (payload !== "[DONE]") yield JSON.parse(payload) as Chunk;
			}
			end = buffer.indexOf("\n");
		}
	}
}

async function processing() {
	const response = await fetch(`${base}/metrics`);
	if (!response.ok) return null;
	const line = (await response.text())
		.split("\n")
		.find((l) => l.startsWith("llamacpp:requests_processing"));
	return line ? Number(line.split(" ").at(-1)) : null;
}

async function record(
	request: Job,
	forced: RawRecording | undefined,
): Promise<RawRecording> {
	const prompt = await template(request);
	const before = await processing();
	const body: Record<string, unknown> = {
		prompt,
		n_predict: forced ? forced.tokens + 16 : request.limit,
		temperature: 0,
		top_k: 1,
		seed: 7,
		stream: true,
		timings_per_token: true,
		return_tokens: true,
	};
	if (forced) {
		body.grammar = grammar(forced.passes.flatMap((p) => p.pieces).join(""));
	}

	const response = await post("/completion", body);
	const passes: RawPass[] = [];
	let moment = -1;
	let drafted = 0;
	let kept = 0;
	let promptTokens = 0;
	let promptMs = 0;

	for await (const chunk of chunks(response)) {
		const t = chunk.timings;
		if (chunk.stop) {
			if (t?.prompt_n) promptTokens = t.prompt_n;
			if (t?.prompt_ms) promptMs = t.prompt_ms;
		}
		if (!t || !chunk.tokens?.length) continue;
		promptTokens = t.prompt_n ?? promptTokens;
		promptMs = t.prompt_ms ?? promptMs;
		const ms = t.predicted_ms ?? 0;
		const d = t.draft_n ?? 0;
		const k = t.draft_n_accepted ?? 0;
		if (ms !== moment) {
			passes.push({
				at: ms,
				ms: moment < 0 ? 0 : ms - moment,
				tokens: [],
				pieces: [],
				drafted: d - drafted,
				kept: k - kept,
			});
			moment = ms;
			drafted = d;
			kept = k;
		} else {
			const last = passes[passes.length - 1];
			last.drafted += d - drafted;
			last.kept += k - kept;
			drafted = d;
			kept = k;
		}
		const last = passes[passes.length - 1];
		last.tokens.push(...chunk.tokens);
		last.pieces.push(chunk.content ?? "");
	}

	const after = await processing();
	const tokens = passes.reduce((sum, p) => sum + p.tokens.length, 0);

	return {
		request: request.id,
		source,
		recordedAt: new Date().toISOString(),
		promptTokens,
		promptMs,
		tokens,
		others: { before, after },
		passes,
	};
}

const previous: RawRecording[] = values.from
	? JSON.parse(readFileSync(values.from, "utf8"))
	: [];
const results: RawRecording[] = [];

const probes: Job[] = Array.from({ length: Number(values.probes) }, () => ({
	id: "probe",
	label: "Probe",
	summary: "A two-token probe.",
	think: false,
	limit: 2,
	ask: `${crypto.randomUUID()}\n\nSay hello.`,
}));

const jobs: Job[] = probes.length
	? probes
	: REQUESTS.filter((r) => !chosen || chosen.has(r.id)).flatMap((r) =>
			Array.from({ length: Number(values.repeat) }, () => r),
		);

for (const request of jobs) {
	const forced = previous.find((r) => r.request === request.id);
	if (values.from && !forced)
		throw new Error(`${request.id}: nothing to force`);
	const result = await record(request, forced);
	if (forced) {
		const text = (r: RawRecording) =>
			r.passes.flatMap((p) => p.pieces).join("");
		if (text(forced) !== text(result)) {
			throw new Error(`${request.id}: the replay wrote different text`);
		}
		if (forced.tokens !== result.tokens) {
			console.warn(
				`${request.id}: same text in ${result.tokens} tokens instead of ${forced.tokens}`,
			);
		}
	}
	const seconds = result.passes.reduce((sum, p) => sum + p.ms, 0) / 1000;
	console.log(
		`${source} ${request.id}: ${result.tokens} tokens in ${result.passes.length} passes, ${seconds.toFixed(1)} s, prompt ${result.promptTokens} in ${(result.promptMs / 1000).toFixed(1)} s, others ${result.others.before}/${result.others.after}`,
	);
	results.push(result);
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(results)}\n`);
