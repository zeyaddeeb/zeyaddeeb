export type Mark = "kept" | "cut" | "added";

export interface Run {
	mark: Mark;
	text: string;
	words: number;
}

interface Token {
	word: string;
	text: string;
}

const TOKEN = /([\p{L}\p{N}_]+|[^\s\p{L}\p{N}_])(\s*)/gu;
const MAX_CELLS = 2_500_000;

const WORD = /[\p{L}\p{N}]/u;

export function tokenize(text: string): Token[] {
	return Array.from(text.trim().matchAll(TOKEN), (match) => ({
		word: match[1],
		text: match[0],
	}));
}

function table(a: Token[], b: Token[]): Uint16Array {
	const width = b.length + 1;
	const lengths = new Uint16Array((a.length + 1) * width);

	for (let i = a.length - 1; i >= 0; i--)
		for (let j = b.length - 1; j >= 0; j--)
			lengths[i * width + j] =
				a[i].word === b[j].word
					? lengths[(i + 1) * width + j + 1] + 1
					: Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);

	return lengths;
}

function middle(a: Token[], b: Token[]): [Mark, Token][] {
	if (a.length * b.length > MAX_CELLS)
		return [
			...a.map((t): [Mark, Token] => ["cut", t]),
			...b.map((t): [Mark, Token] => ["added", t]),
		];

	const lengths = table(a, b);
	const width = b.length + 1;
	const out: [Mark, Token][] = [];
	let i = 0;
	let j = 0;

	while (i < a.length && j < b.length) {
		if (a[i].word === b[j].word) {
			out.push(["kept", b[j]]);
			i++;
			j++;
		} else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) {
			out.push(["cut", a[i]]);
			i++;
		} else {
			out.push(["added", b[j]]);
			j++;
		}
	}

	for (; i < a.length; i++) out.push(["cut", a[i]]);
	for (; j < b.length; j++) out.push(["added", b[j]]);

	return out;
}

interface Edit {
	cut: Token[];
	added: Token[];
}

type Segment = { kept: Token[] } | Edit;

const isEdit = (segment: Segment): segment is Edit => !("kept" in segment);

function count(tokens: Token[]): number {
	return tokens.filter((t) => WORD.test(t.word)).length;
}

function weight(edit: Edit): number {
	return Math.max(count(edit.cut), count(edit.added));
}

function segments(sequence: [Mark, Token][]): Segment[] {
	const out: Segment[] = [];

	for (const [mark, token] of sequence) {
		const last = out.at(-1);

		if (mark === "kept") {
			if (last && !isEdit(last)) last.kept.push(token);
			else out.push({ kept: [token] });
		} else if (last && isEdit(last)) last[mark].push(token);
		else
			out.push(
				mark === "cut"
					? { cut: [token], added: [] }
					: { cut: [], added: [token] },
			);
	}

	return out;
}

function cleanup(input: Segment[]): Segment[] {
	const list = [...input];
	let i = 1;

	while (i < list.length - 1) {
		const before = list[i - 1];
		const here = list[i];
		const after = list[i + 1];

		if (
			isEdit(before) &&
			isEdit(after) &&
			!isEdit(here) &&
			count(here.kept) < weight(before) &&
			count(here.kept) < weight(after)
		) {
			list.splice(i - 1, 3, {
				cut: [...before.cut, ...here.kept, ...after.cut],
				added: [...before.added, ...here.kept, ...after.added],
			});
			i = Math.max(1, i - 2);
		} else i++;
	}

	return list;
}

function flatten(list: Segment[]): [Mark, Token][] {
	return list.flatMap((segment): [Mark, Token][] =>
		isEdit(segment)
			? [
					...segment.cut.map((t): [Mark, Token] => ["cut", t]),
					...segment.added.map((t): [Mark, Token] => ["added", t]),
				]
			: segment.kept.map((t): [Mark, Token] => ["kept", t]),
	);
}

export function marks(draft: string, final: string): Run[] {
	const a = tokenize(draft);
	const b = tokenize(final);
	let start = 0;

	while (
		start < a.length &&
		start < b.length &&
		a[start].word === b[start].word
	)
		start++;

	let end = 0;

	while (
		end < a.length - start &&
		end < b.length - start &&
		a[a.length - 1 - end].word === b[b.length - 1 - end].word
	)
		end++;

	const sequence = flatten(
		cleanup(
			segments([
				...b.slice(0, start).map((t): [Mark, Token] => ["kept", t]),
				...middle(
					a.slice(start, a.length - end),
					b.slice(start, b.length - end),
				),
				...b.slice(b.length - end).map((t): [Mark, Token] => ["kept", t]),
			]),
		),
	);

	const runs: Run[] = [];

	for (const [mark, token] of sequence) {
		const last = runs.at(-1);
		const words = WORD.test(token.word) ? 1 : 0;

		if (last && last.mark === mark) {
			last.text += token.text;
			last.words += words;
		} else runs.push({ mark, text: token.text, words });
	}

	return runs;
}

export interface Tally {
	kept: number;
	cut: number;
	added: number;
}

export function tally(runs: Run[]): Tally {
	const out: Tally = { kept: 0, cut: 0, added: 0 };

	for (const run of runs) out[run.mark] += run.words;

	return out;
}

export function isBlock(run: Run): boolean {
	return run.mark === "cut" && (run.text.match(/\n/g)?.length ?? 0) >= 2;
}
