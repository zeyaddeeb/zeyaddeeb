"use client";

import { LifeArrow } from "@zeyaddeeb/ui";
import type { Status } from "@zeyaddeeb/understudy";
import {
	type CSSProperties,
	type KeyboardEvent,
	useRef,
	useState,
} from "react";
import { type Book, cueNumber, type Phase, useBook } from "./load";
import { Nights } from "./nights";
import { Progress } from "./progress";
import { Runs } from "./runs";
import { BlankSheet, Sheet, VIEWS, type View } from "./sheet";
import { moment, onStage } from "./words";
import "./off-book.css";

type Panel = "script" | "nights" | "runs";

const PANELS: { value: Panel; label: string }[] = [
	{ value: "script", label: "Script" },
	{ value: "nights", label: "Nights" },
	{ value: "runs", label: "Runs" },
];

function StageLine({
	phase,
	status,
	missed,
}: {
	phase: Phase;
	status: Status | null;
	missed: boolean;
}) {
	if (phase !== "ready" || !status)
		return (
			<p className="ob-stageline">
				<span>
					{phase === "loading"
						? "Opening the prompt book"
						: phase === "unreachable"
							? "The record did not load"
							: "magenta has not reported yet"}
				</span>
			</p>
		);

	return (
		<p className="ob-stageline">
			<span>
				On stage:{" "}
				<span className="ob-stageline__value">{onStage(status.serving)}</span>
			</span>
			<span>{status.base}</span>
			<span>
				{missed
					? "That page did not load"
					: status.training
						? `Rehearsing, step ${status.training.step} of ${status.training.iters}`
						: `Last report ${moment(status.updatedAt)}`}
			</span>
		</p>
	);
}

function Cues({ book }: { book: Book }) {
	const tabs = useRef<(HTMLButtonElement | null)[]>([]);
	const { shelf, index, turning } = book;
	const leaves = shelf?.leaves ?? [];
	const count = Math.max(leaves.length, 1);
	const disabled = leaves.length === 0;

	const move = (next: number) => {
		const bounded = Math.min(Math.max(next, 0), count - 1);

		book.pick(bounded);
		tabs.current[bounded]?.focus();
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const step: Record<string, number> = {
			ArrowLeft: index - 1,
			ArrowRight: index + 1,
			Home: 0,
			End: count - 1,
		};

		if (!(event.key in step)) return;

		event.preventDefault();
		move(step[event.key]);
	};

	return (
		<div className="ob-cues">
			<button
				type="button"
				className="ob-cues__step"
				aria-label="Earlier cues"
				disabled={!shelf || shelf.page >= shelf.pages || turning}
				onClick={() => book.turn("earlier")}
			>
				<LifeArrow direction="left" seed="off-book-previous" />
			</button>
			<div
				className="ob-cues__list"
				role="tablist"
				aria-label="Cues"
				onKeyDown={onKeyDown}
			>
				{(disabled ? [null] : leaves).map((leaf, i) => (
					<button
						key={leaf?.id ?? "blank"}
						ref={(node) => {
							tabs.current[i] = node;
						}}
						type="button"
						role="tab"
						id={`ob-cue-${i}`}
						aria-selected={i === index}
						aria-controls="ob-sheet"
						tabIndex={i === index ? 0 : -1}
						disabled={disabled}
						className="ob-cues__cue"
						onClick={() => book.pick(i)}
					>
						{shelf && leaf ? cueNumber(shelf, i) : 1}
					</button>
				))}
			</div>
			<button
				type="button"
				className="ob-cues__step"
				aria-label="Later cues"
				disabled={!shelf || shelf.page <= 1 || turning}
				onClick={() => book.turn("later")}
			>
				<LifeArrow direction="right" seed="off-book-next" />
			</button>
		</div>
	);
}

function Views({
	view,
	disabled,
	onView,
}: {
	view: View;
	disabled: boolean;
	onView: (v: View) => void;
}) {
	const at = VIEWS.findIndex((v) => v.value === view);

	return (
		<fieldset
			className="ob-views"
			disabled={disabled}
			style={{ "--ob-at": at } as CSSProperties}
		>
			<legend className="ob-sr">Show</legend>
			<span className="ob-views__mark" aria-hidden="true" />
			{VIEWS.map((v) => (
				<button
					key={v.value}
					type="button"
					className="ob-views__view"
					aria-pressed={v.value === view}
					onClick={() => onView(v.value)}
				>
					{v.label}
				</button>
			))}
		</fieldset>
	);
}

export function OffBook() {
	const book = useBook();
	const [panel, setPanel] = useState<Panel>("script");
	const [view, setView] = useState<View>("marked");
	const { phase, status, shelf, index, direction } = book;
	const page = shelf?.leaves[index];
	const known = phase === "ready";

	return (
		<>
			<div className="ob" data-panel={panel}>
				<fieldset className="ob-tabs">
					<legend className="ob-sr">Show</legend>
					{PANELS.map((p) => (
						<button
							key={p.value}
							type="button"
							aria-pressed={panel === p.value}
							className="ob-tabs__tab"
							onClick={() => setPanel(p.value)}
						>
							{p.label}
						</button>
					))}
				</fieldset>

				<div className="ob-book" data-part="script">
					<StageLine phase={phase} status={status} missed={book.missed} />
					<div
						className="ob-sheet"
						id="ob-sheet"
						role="tabpanel"
						aria-labelledby={`ob-cue-${index}`}
					>
						{phase === "loading" ? (
							<BlankSheet title="Cue">
								<p className="ob-blank" data-quiet="true">
									Opening the prompt book.
								</p>
							</BlankSheet>
						) : phase === "unreachable" ? (
							<BlankSheet title="Cue">
								<p className="ob-blank">
									Networking issues. Try again in a minute.
								</p>
							</BlankSheet>
						) : page && shelf ? (
							<Sheet
								key={page.id}
								page={page}
								number={cueNumber(shelf, index)}
								view={view}
								base={status?.base ?? null}
								direction={direction}
							/>
						) : (
							<BlankSheet title="Cue">
								<p className="ob-blank">
									No pages yet. magenta drafts a few lines every night. A page
									lands here when I accept one and mark it public.
								</p>
							</BlankSheet>
						)}
					</div>
					<div className="ob-controls">
						<Cues book={book} />
						<Views view={view} disabled={!page} onView={setView} />
					</div>
				</div>

				<div className="ob-side">
					<div className="ob-side__part" data-part="nights">
						<Nights status={status} known={known} />
					</div>
					<div className="ob-side__part" data-part="runs">
						<Runs status={status} known={known} />
					</div>
				</div>
			</div>
			<Progress
				shelf={shelf}
				status={status}
				known={known}
				activeId={page?.id ?? null}
			/>
		</>
	);
}
