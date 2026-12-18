"use client";

import { type KeyboardEvent, type PointerEvent, type Ref, useId } from "react";

const THUMB = 18;

const STEPS: Record<string, number> = {
	ArrowRight: 1,
	ArrowUp: 1,
	ArrowLeft: -1,
	ArrowDown: -1,
	PageUp: 10,
	PageDown: -10,
};

interface SliderProps {
	ref?: Ref<HTMLDivElement>;
	label: string;
	value: number;
	max: number;
	unit: string;
	track: string;
	thumb: string;
	onChange: (value: number) => void;
}

export function Slider({
	ref,
	label,
	value,
	max,
	unit,
	track,
	thumb,
	onChange,
}: SliderProps) {
	const labelId = useId();
	const shown = Math.round(value);

	const set = (next: number) => {
		const kept = Math.min(max, Math.max(0, next));

		if (kept !== shown) onChange(kept);
	};

	const follow = (event: PointerEvent<HTMLDivElement>) => {
		const rail = event.currentTarget.getBoundingClientRect();
		const part = (event.clientX - rail.left - THUMB / 2) / (rail.width - THUMB);

		set(Math.round(part * max));
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const step = STEPS[event.key];

		if (step !== undefined) set(shown + step);
		else if (event.key === "Home") set(0);
		else if (event.key === "End") set(max);
		else return;

		event.preventDefault();
	};

	return (
		<div>
			<div className="flex justify-between text-xs text-neutral-400">
				<span id={labelId}>{label}</span>
				<span className="tabular-nums">{`${shown}${unit}`}</span>
			</div>
			<div
				ref={ref}
				role="slider"
				tabIndex={0}
				aria-labelledby={labelId}
				aria-valuemin={0}
				aria-valuemax={max}
				aria-valuenow={shown}
				aria-valuetext={`${shown}${unit}`}
				onKeyDown={onKeyDown}
				onPointerDown={(event) => {
					event.currentTarget.setPointerCapture(event.pointerId);

					if (event.pointerType !== "touch") follow(event);
				}}
				onPointerMove={(event) => {
					const { currentTarget: rail, pointerId } = event;

					if (!rail.hasPointerCapture(pointerId)) return;

					if (event.buttons > 0) follow(event);
					else rail.releasePointerCapture(pointerId);
				}}
				onPointerUp={(event) => {
					if (event.pointerType === "touch") follow(event);
				}}
				className="group/slider relative h-9 cursor-pointer touch-pan-y select-none outline-none"
			>
				<div
					className="absolute inset-x-0 top-1/2 h-2.5 -translate-y-1/2 rounded-full"
					style={{ background: track }}
				/>
				<div
					className="@container absolute inset-y-0"
					style={{ left: THUMB / 2, right: THUMB / 2 }}
				>
					<span
						className="absolute top-1/2 rounded-full border-2 border-white shadow transition-none shadow-black/60 outline-neutral-300 group-focus-visible/slider:outline-2 group-focus-visible/slider:outline-offset-2"
						style={{
							width: THUMB,
							height: THUMB,
							left: -THUMB / 2,
							marginTop: -THUMB / 2,
							background: thumb,
							transform: `translateX(${(value / max) * 100}cqw)`,
						}}
					/>
				</div>
			</div>
		</div>
	);
}
