"use client";

import { type CSSProperties, type ReactNode, useId, useState } from "react";
import { isBlock, type Run } from "./marks";
import type { Page } from "./script";
import { drafter, KIND, moment, plural } from "./words";

export type View = "draft" | "marked" | "final";

export const VIEWS: { value: View; label: string }[] = [
	{ value: "draft", label: "Draft" },
	{ value: "marked", label: "Marked" },
	{ value: "final", label: "Final" },
];

function BlockCut({ run }: { run: Run }) {
	const [open, setOpen] = useState(false);
	const id = useId();

	return (
		<span className="ob-block" data-open={open}>
			<button
				type="button"
				className="ob-block__fold"
				aria-expanded={open}
				aria-controls={id}
				onClick={() => setOpen((value) => !value)}
			>
				Cut, {plural(run.words, "word")}
				<span className="ob-block__sign" aria-hidden="true" />
			</button>
			<del id={id} className="ob-cut ob-cut--block">
				{run.text}
			</del>
		</span>
	);
}

function Line({ runs, view }: { runs: Run[]; view: View }) {
	return runs.map((run, index) => {
		const key = `${index}-${run.mark}`;

		if (run.mark === "kept") return <span key={key}>{run.text}</span>;

		if (view === "draft")
			return run.mark === "cut" ? <span key={key}>{run.text}</span> : null;

		if (view === "final")
			return run.mark === "added" ? <span key={key}>{run.text}</span> : null;

		if (run.mark === "added")
			return (
				<ins key={key} className="ob-add">
					{run.text}
				</ins>
			);

		return isBlock(run) ? (
			<BlockCut key={key} run={run} />
		) : (
			<del key={key} className="ob-cut">
				{run.text}
			</del>
		);
	});
}

function Margin({ page, base }: { page: Page; base: string | null }) {
	const asWritten = page.verdict === "approved";

	return (
		<aside className="ob-margin" aria-label="Prompter’s notes">
			<p className="ob-stamp" data-verdict={page.verdict}>
				{asWritten ? "As written" : "Corrected"}
			</p>
			<dl className="ob-tally">
				<div>
					<dt>Kept</dt>
					<dd>{page.tally.kept}</dd>
				</div>
				<div data-mark="cut">
					<dt>Cut</dt>
					<dd>{page.tally.cut}</dd>
				</div>
				<div data-mark="added">
					<dt>Added</dt>
					<dd>{page.tally.added}</dd>
				</div>
			</dl>
			<p className="ob-margin__note">
				Drafted by {drafter(page.model, base)}. Marked {moment(page.decidedAt)}.
			</p>
		</aside>
	);
}

export function Sheet({
	page,
	number,
	view,
	base,
	direction,
}: {
	page: Page;
	number: number;
	view: View;
	base: string | null;
	direction: number;
}) {
	const thread =
		page.thread.length > 0 ? (
			<details className="ob-thread">
				<summary>
					{page.kind === "task"
						? "Earlier steps in the simulation"
						: "Earlier in this thread"}
				</summary>
				{page.thread.map((line, i) => (
					<p key={`${i}-${line}`} className="ob-line">
						{line}
					</p>
				))}
			</details>
		) : null;

	return (
		<article
			className="ob-sheet__leaf"
			style={{ "--ob-dir": direction } as CSSProperties}
			aria-label={`Cue ${number}: ${page.title}`}
		>
			<header className="ob-sheet__head">
				<span className="ob-sheet__cue">Cue {number}</span>
				<span>{KIND[page.kind]}</span>
				<span className="ob-sheet__title">{page.title}</span>
			</header>
			<div className="ob-sheet__body">
				<div className="ob-script">
					{page.direction ? (
						<p className="ob-direction">({page.direction})</p>
					) : null}
					{page.kind !== "task" ? thread : null}
					<p className="ob-speaker">{page.speaker}</p>
					<p className="ob-line">{page.cue}</p>
					{page.kind === "task" ? thread : null}
					<p className="ob-speaker">Understudy</p>
					<div className="ob-line" data-view={view}>
						<Line runs={page.runs} view={view} />
					</div>
				</div>
				<Margin page={page} base={base} />
			</div>
		</article>
	);
}

export function BlankSheet({
	title,
	children,
}: {
	title: string;
	children: ReactNode;
}) {
	return (
		<div className="ob-sheet__leaf ob-sheet__leaf--blank">
			<header className="ob-sheet__head">
				<span className="ob-sheet__cue">{title}</span>
			</header>
			<div className="ob-sheet__blank">{children}</div>
		</div>
	);
}
