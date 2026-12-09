"use client";

import { LifeArrow } from "@zeyaddeeb/ui";
import type { KeyboardEvent, PointerEvent } from "react";
import { grouped } from "./keys";
import { type Band, positionOf, rowAt } from "./scale";

const PAGE = 1 / 48;

interface DialProps {
	row: number;
	total: number;
	bands: readonly Band[];
	onRow: (row: number) => void;
}

const percent = (p: number) => `${(p * 100).toFixed(3)}%`;

const labeled = (b: Band, i: number, all: readonly Band[]) =>
	i === 0 || i === all.length - 1 || (b.length % 10 === 0 && b.length >= 20);

export function Dial({ row, total, bands, onRow }: DialProps) {
	const at = positionOf(row, total);

	const fromPointer = (event: PointerEvent<HTMLDivElement>) => {
		const box = event.currentTarget.getBoundingClientRect();
		onRow(rowAt((event.clientX - box.left) / box.width, total));
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const moves: Record<string, () => number> = {
			ArrowLeft: () => row - 1,
			ArrowDown: () => row - 1,
			ArrowRight: () => row + 1,
			ArrowUp: () => row + 1,
			PageDown: () => rowAt(at - PAGE, total),
			PageUp: () => rowAt(at + PAGE, total),
			Home: () => 1,
			End: () => total,
		};
		const move = moves[event.key];
		if (!move) return;
		event.preventDefault();
		onRow(Math.min(total, Math.max(1, move())));
	};

	return (
		<div className="mk-dial">
			<button
				type="button"
				className="mk-dial__step"
				aria-label="Previous row"
				disabled={row <= 1}
				onClick={() => onRow(row - 1)}
			>
				<LifeArrow direction="left" seed="monkeys-back" />
			</button>
			<div
				className="mk-dial__track"
				role="slider"
				tabIndex={0}
				aria-label="Row of Turing’s list"
				aria-valuemin={1}
				aria-valuemax={total}
				aria-valuenow={row}
				aria-valuetext={`row ${grouped(row)}`}
				onKeyDown={onKeyDown}
				onPointerDown={(event) => {
					event.currentTarget.setPointerCapture(event.pointerId);
					fromPointer(event);
				}}
				onPointerMove={(event) => {
					if (event.currentTarget.hasPointerCapture(event.pointerId)) {
						fromPointer(event);
					}
				}}
			>
				<span className="mk-dial__rail" aria-hidden="true" />
				{bands.map((b, i, all) => (
					<span
						key={b.length}
						className="mk-dial__tick"
						data-labeled={labeled(b, i, all) || undefined}
						style={{ left: percent(positionOf(b.first, total)) }}
						aria-hidden="true"
					>
						{labeled(b, i, all) ? (
							<span className="mk-dial__label">{b.length}</span>
						) : null}
					</span>
				))}
				<span
					className="mk-dial__carriage"
					style={{ transform: `translateX(${percent(at)})` }}
					aria-hidden="true"
				>
					<span className="mk-dial__thumb" />
				</span>
			</div>
			<button
				type="button"
				className="mk-dial__step"
				aria-label="Next row"
				disabled={row >= total}
				onClick={() => onRow(row + 1)}
			>
				<LifeArrow direction="right" seed="monkeys-on" />
			</button>
		</div>
	);
}
