"use client";

import { Dial } from "./dial";
import { BANDS, TOTAL, TURING_ROW } from "./facts";
import { grouped } from "./keys";
import type { ListState } from "./list-store";
import { SLOTS, SPAN } from "./protocol";
import { bandOf } from "./scale";

const JUMPS = [
	{ label: "Row 1", row: 1 },
	{ label: "Turing’s machine", row: TURING_ROW },
	{ label: "Last row", row: TOTAL },
] as const;

const flip = (c: string | undefined) =>
	c === "0" ? "1" : c === "1" ? "0" : "?";

function tag(row: number) {
	if (row === TURING_ROW) return "Turing’s own machine I";
	if (row === 1) return "The first row";
	if (row === TOTAL) return "The last 47-digit row";
	return "";
}

const lettersOf = (digits: string) =>
	digits.replace(/[1-7]/g, (d) => "ACDLRN;"[Number(d) - 1]);

interface ListPanelProps {
	list: ListState;
	focus: number;
	onFocus: (row: number) => void;
	onPick: (digits: string, row: number) => void;
}

export function ListPanel({ list, focus, onFocus, onPick }: ListPanelProps) {
	const { rows, first } = list;
	const current = rows.find((r) => Number(r.row) === focus) ?? null;
	const band = bandOf(focus, BANDS);
	const diagonal = Array.from({ length: SPAN }, (_, j) => rows[j]?.cells[j]);
	const mine = focus - first;

	return (
		<div className="mk-list">
			<div className="mk-list__head">
				<p className="mk-eyebrow">
					<span>Row</span>
					<span className="mk-list__tag">{tag(focus)}</span>
				</p>
				<p className="mk-list__row">{grouped(focus)}</p>
				<p className="mk-list__number" title={current?.digits}>
					{current ? lettersOf(current.digits) : " "}
				</p>
				<p className="mk-list__meta">
					{band ? `${band.length} digits` : " "}
					{current ? (
						<>
							<span aria-hidden="true"> · </span>
							figure {grouped(focus)} is {current.cells[mine] ?? "?"}, so β
							there is {flip(current.cells[mine])}
						</>
					) : null}
				</p>
			</div>

			<figure
				className="mk-grid"
				data-pending={list.pending || undefined}
				aria-label={`Rows ${grouped(first)} to ${grouped(first + SPAN - 1)} with their figures`}
			>
				<span className="mk-grid__corner mk-eyebrow" aria-hidden="true">
					figure {grouped(first)} →
				</span>
				{rows.map((r, i) => {
					const row = Number(r.row);
					return (
						<div
							key={SLOTS[i]}
							className="mk-grid__row"
							data-focus={row === focus || undefined}
						>
							<button
								type="button"
								className="mk-grid__label"
								onClick={() => {
									onFocus(row);
									onPick(r.digits, row);
								}}
								aria-label={`Row ${grouped(row)}: put it in the typewriter`}
							>
								<span>{grouped(row)}</span>
							</button>
							{[...r.cells].map((c, j) => (
								<span
									key={SLOTS[j]}
									className="mk-cell"
									data-v={c}
									data-diagonal={i === j || undefined}
									aria-hidden="true"
								/>
							))}
							<span className="mk-grid__dn" aria-hidden="true">
								<span>{lettersOf(r.digits)}</span>
							</span>
						</div>
					);
				})}
				<div className="mk-grid__row mk-grid__beta">
					<span className="mk-grid__label mk-grid__label--beta">β</span>
					{diagonal.map((c, j) => (
						<span
							key={SLOTS[j]}
							className="mk-cell mk-cell--beta"
							data-v={flip(c)}
							aria-hidden="true"
						/>
					))}
				</div>
			</figure>

			<Dial row={focus} total={TOTAL} bands={BANDS} onRow={onFocus} />

			<div className="mk-jumps">
				{JUMPS.map((j) => (
					<button
						key={j.label}
						type="button"
						className="mk-chip"
						aria-pressed={focus === j.row}
						onClick={() => onFocus(j.row)}
					>
						{j.label}
					</button>
				))}
			</div>
		</div>
	);
}
