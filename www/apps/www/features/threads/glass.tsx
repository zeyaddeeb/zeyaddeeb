"use client";

import { Fragment, memo, useEffect, useMemo, useRef } from "react";
import {
	BOLTS,
	type BoltId,
	Drafter,
	type LaidBolt,
	type LaidPick,
} from "./cloth";
import { say } from "./say";

type State = "done" | "now" | "next";

function Piece({ text }: { text: string }) {
	const lines = text.replace(/\t/g, "    ").split("\n");
	return (
		<>
			{lines.map((line, i) => (
				<Fragment key={i}>
					{i > 0 ? <span className="tc-nl" aria-hidden="true" /> : null}
					{line}
				</Fragment>
			))}
		</>
	);
}

const Row = memo(function Row({
	pick,
	pieces,
	state,
}: {
	pick: LaidPick;
	pieces: string[];
	state: State;
}) {
	const kind = pick.drafter === Drafter.Copier ? "copier" : "head";
	const cells = pieces.map((text, i) => {
		const guessed = i < pick.kept;
		return (
			<span
				key={i}
				className={`tc-cell tc-cell--${guessed ? kind : "own"}`}
				data-empty={text === "" || undefined}
			>
				<Piece text={text} />
			</span>
		);
	});

	return (
		<li className="tc-row" data-state={state} data-pick={pick.index}>
			<span className="tc-row__n">{pick.index + 1}</span>
			<span className="tc-row__cells">
				{cells}
				{pick.thrown > 0 ? (
					<span className="sr-only">
						{pick.thrown === 1
							? "1 guess thrown away"
							: `${pick.thrown} guesses thrown away`}
					</span>
				) : null}
				{pick.thrown > 0 && pick.drafter === Drafter.Copier ? (
					<span
						className="tc-cell tc-cell--thrown tc-cell--bar"
						aria-hidden="true"
					>
						{pick.thrown} thrown
					</span>
				) : null}
				{pick.thrown > 0 && pick.drafter !== Drafter.Copier
					? Array.from({ length: pick.thrown }, (_, i) => (
							<span
								key={`x${i}`}
								className="tc-cell tc-cell--thrown"
								aria-hidden="true"
							/>
						))
					: null}
			</span>
			<span className="tc-row__ms">{Math.round(pick.end - pick.start)}</span>
		</li>
	);
});

interface GlassProps {
	bolt: LaidBolt;
	text: string;
	time: number;
	focus: BoltId;
	onFocus: (bolt: BoltId) => void;
}

export function Glass({ bolt, text, time, focus, onFocus }: GlassProps) {
	const list = useRef<HTMLOListElement>(null);

	const pieces = useMemo(() => {
		const out: string[][] = [];
		let char = 0;
		let token = 0;
		for (const pick of bolt.picks) {
			const own: string[] = [];
			for (let i = 0; i < pick.tokens; i++) {
				const length = bolt.lengths[token];
				own.push(text.slice(char, char + length));
				char += length;
				token++;
			}
			out.push(own);
		}
		return out;
	}, [bolt, text]);

	let now = 0;
	for (let i = 0; i < bolt.picks.length; i++) {
		if (bolt.picks[i].end <= time) now = i;
		else break;
	}
	const current = bolt.picks[now];

	useEffect(() => {
		const el = list.current;
		const row = el?.querySelector<HTMLElement>(`[data-pick="${now}"]`);
		if (!el || !row) return;
		const top = row.offsetTop - el.offsetTop;
		const bottom = top + row.offsetHeight;
		if (top < el.scrollTop || bottom > el.scrollTop + el.clientHeight) {
			el.scrollTop = Math.max(0, top - el.clientHeight * 0.4);
		}
	}, [now, bolt]);

	return (
		<div className="tc-glass">
			<div className="tc-glass__head">
				<p className="tc-eyebrow">Pick glass</p>
				<fieldset className="tc-plates tc-plates--bolts">
					<legend className="sr-only">Bolt to read</legend>
					{BOLTS.map((b) => (
						<button
							key={b.id}
							type="button"
							className="tc-plate"
							aria-pressed={focus === b.id}
							onClick={() => onFocus(b.id)}
						>
							{b.label}
						</button>
					))}
				</fieldset>
			</div>
			<p className="tc-glass__say" aria-live="polite">
				<span className="tc-glass__pass">
					Pass {now + 1} of {bolt.picks.length}
				</span>
				<span className="tc-glass__line">{say(bolt.id, current)}</span>
			</p>
			<ol ref={list} className="tc-glass__picks" aria-label="Passes">
				{bolt.picks.map((pick, i) => (
					<Row
						key={pick.index}
						pick={pick}
						pieces={pieces[i]}
						state={i < now ? "done" : i === now ? "now" : "next"}
					/>
				))}
			</ol>
			<ul className="tc-legend" aria-label="Key">
				<li>
					<span className="tc-swatch tc-swatch--own" />
					Model wrote it
				</li>
				<li>
					<span className="tc-swatch tc-swatch--head" />
					Head guessed it
				</li>
				<li>
					<span className="tc-swatch tc-swatch--copier" />
					Copied from earlier
				</li>
				<li>
					<span className="tc-swatch tc-swatch--thrown" />
					Guess thrown away
				</li>
			</ul>
		</div>
	);
}
