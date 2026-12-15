"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/lib/hooks/use-animation-activity";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import { Actions, Examples, Ledger } from "./ledger";
import { Bet, Counts, Key, Readout } from "./legend";
import { BUDGET, caption, count, EXAMPLES, MAX_TERMS } from "./model";
import type { Edit, Picked, Slot } from "./protocol";
import { Square } from "./square";
import { useCrowd } from "./use-crowd";
import "./programs.css";
import "./phone.css";

const FEED_MS = 520;

function hintFor(terms: number[], phone: boolean) {
	const act = phone ? "Tap" : "Point at";

	if (terms.length === 0) return `${act} a tile to read its program.`;

	return `${act} a tile in either square to find it in the other. Circles mark the loudest survivors.`;
}

export function ProgramsLab() {
	const root = useRef<HTMLDivElement>(null);
	const reduced = useReducedMotion();
	const phone = useMediaQuery("(max-width: 640px)");
	const [focus, setFocus] = useState<Picked | null>(null);
	const { state, edit, fit, pick, leave } = useCrowd(root, setFocus);
	const [draft, setDraft] = useState("");
	const [playing, setPlaying] = useState<string | null>(null);
	const [big, setBig] = useState<Slot>(1);
	const timers = useRef<number[]>([]);

	const stop = useCallback(() => {
		for (const id of timers.current) window.clearTimeout(id);
		timers.current = [];
		setPlaying(null);
	}, []);

	useEffect(() => stop, [stop]);

	const pop = () => {
		stop();
		edit({ op: "pop" });
	};

	const clear = () => {
		stop();
		setDraft("");
		edit({ op: "clear" });
	};

	const commit = () => {
		if (draft === "" || draft === "-") return;

		stop();
		edit({ op: "push", value: Number(draft) });
		setDraft("");
	};

	const feed = (id: string) => {
		const example = EXAMPLES.find((e) => e.id === id);

		if (!example) return;

		clear();

		const pushes = example.terms.map((value): Edit => ({ op: "push", value }));

		if (reduced) {
			edit(...pushes);
			return;
		}

		setPlaying(id);
		timers.current = pushes.map((push, i) =>
			window.setTimeout(
				() => {
					edit(push);
					if (i === pushes.length - 1) setPlaying(null);
				},
				(i + 1) * FEED_MS,
			),
		);
	};

	const tally = state.round?.tally ?? null;
	const terms = tally?.terms ?? [];
	const guesses = state.round?.guesses ?? [];
	const squares: { slot: Slot; title: string; note: string }[] = [
		{
			slot: 0,
			title: "Every program",
			note: tally ? `${count(tally.considered)} run` : "",
		},
		{
			slot: 1,
			title: "Only the ones that fit",
			note: tally ? `${count(tally.fitting)} rules fit` : "",
		},
	];

	return (
		<div className="ep" data-big={big} ref={root}>
			<p className="ep-caption">
				{tally
					? caption(tally)
					: `Writing down every program up to ${BUDGET} bits…`}
			</p>

			<Examples playing={playing} onExample={feed} />

			<Ledger
				terms={terms}
				guesses={guesses}
				next={tally?.votes[0] ?? null}
				draft={draft}
				onDraft={(d) => {
					stop();
					setDraft(d);
				}}
				onCommit={commit}
				onPop={pop}
			/>

			<Actions
				canAdd={draft !== "" && draft !== "-" && terms.length < MAX_TERMS}
				empty={terms.length === 0}
				onCommit={commit}
				onPop={pop}
				onClear={clear}
			/>

			<div className="ep-stage">
				{squares.map(({ slot, title, note }) => (
					<section
						key={slot}
						className="ep-panel"
						data-slot={slot}
						data-role={slot === big ? "big" : "inset"}
						aria-label={title}
					>
						<h2 className="ep-panel__head">
							<span className="ep-panel__title">{title}</span>
							<span className="ep-panel__note">{note}</span>
						</h2>
						<div
							className="ep-panel__square"
							onPointerDownCapture={(e) => {
								if (!phone || slot === big) return;

								e.stopPropagation();
								setBig(slot);
								leave();
							}}
						>
							<Square
								slot={slot}
								picture={state.pictures[slot]}
								focus={focus}
								reduced={reduced}
								name={
									slot === 0
										? "Every program as a tile sized by its vote, colored by the next number it predicts."
										: "The programs that fit your numbers, resized to share the whole square."
								}
								onFit={fit}
								onPick={pick}
								onLeave={leave}
							/>
							<span className="ep-panel__tag" aria-hidden="true">
								{title}
							</span>
						</div>
					</section>
				))}

				<div className="ep-foot ep-foot--map">
					<Readout focus={focus?.tile ?? null} hint={hintFor(terms, phone)} />
					<Key />
				</div>

				<div className="ep-foot ep-foot--fit">
					<Bet tally={tally} />
					<Counts tally={tally} />
				</div>
			</div>

			{state.failed ? (
				<p className="ep-error">
					This needs WebAssembly, which this browser did not load.
				</p>
			) : null}
		</div>
	);
}
