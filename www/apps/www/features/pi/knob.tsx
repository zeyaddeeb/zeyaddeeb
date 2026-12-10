"use client";

import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { label, spoken, TIMEBASES } from "./timebase";

const SWEEP = 270;
const START = -135;
const PIXELS_PER_DETENT = 16;
const SIZE = 132;
const CENTER = SIZE / 2;
const RADIUS = 34;

const angleOf = (step: number) =>
	START + (step / (TIMEBASES.length - 1)) * SWEEP;

const polar = (degrees: number, radius: number) => {
	const radians = ((degrees - 90) * Math.PI) / 180;

	return {
		x: Math.round((CENTER + radius * Math.cos(radians)) * 100) / 100,
		y: Math.round((CENTER + radius * Math.sin(radians)) * 100) / 100,
	};
};

const MARKS = [
	{ step: 0, text: "1 s" },
	{ step: 9, text: "1 ms" },
	{ step: 18, text: "1 µs" },
	{ step: 27, text: "1 ns" },
];

interface KnobProps {
	step: number;
	onStep: (step: number) => void;
}

function Turn({ clockwise }: { clockwise: boolean }) {
	return (
		<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
			<path
				d={
					clockwise
						? "M3.5 9.5a5 5 0 1 0 1.6-5.2"
						: "M12.5 9.5a5 5 0 1 1-1.6-5.2"
				}
				fill="none"
				stroke="currentColor"
				strokeWidth="1.6"
				strokeLinecap="round"
			/>
			<path
				d={clockwise ? "M4.6 1.6l.5 2.9-2.9.4" : "M11.4 1.6l-.5 2.9 2.9.4"}
				fill="none"
				stroke="currentColor"
				strokeWidth="1.6"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

export function Knob({ step, onStep }: KnobProps) {
	const drag = useRef<{ x: number; y: number; step: number } | null>(null);
	const last = TIMEBASES.length - 1;
	const clamp = (s: number) => Math.min(last, Math.max(0, s));
	const pointer = polar(angleOf(step), RADIUS - 6);
	const tip = polar(angleOf(step), RADIUS - 20);

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		event.currentTarget.setPointerCapture(event.pointerId);
		drag.current = { x: event.clientX, y: event.clientY, step };
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const start = drag.current;

		if (!start) return;

		const moved = event.clientX - start.x - (event.clientY - start.y);
		const next = clamp(start.step + Math.round(moved / PIXELS_PER_DETENT));

		if (next !== step) onStep(next);
	};

	const onPointerUp = () => {
		drag.current = null;
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const moves: Record<string, number> = {
			ArrowRight: step + 1,
			ArrowUp: step + 1,
			ArrowLeft: step - 1,
			ArrowDown: step - 1,
			PageUp: step + 3,
			PageDown: step - 3,
			Home: 0,
			End: last,
		};
		const next = moves[event.key];

		if (next === undefined) return;

		event.preventDefault();
		onStep(clamp(next));
	};

	return (
		<div className="pi-knob">
			<button
				type="button"
				className="pi-knob__step"
				aria-label="Slower sweep, more time per division"
				disabled={step <= 0}
				onClick={() => onStep(clamp(step - 1))}
			>
				<Turn clockwise={false} />
			</button>
			<div
				className="pi-knob__dial"
				role="slider"
				tabIndex={0}
				aria-label="Timebase"
				aria-valuemin={0}
				aria-valuemax={last}
				aria-valuenow={step}
				aria-valuetext={spoken(TIMEBASES[step])}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerCancel={onPointerUp}
				onKeyDown={onKeyDown}
			>
				<svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
					{TIMEBASES.map((value, i) => {
						const a = polar(angleOf(i), RADIUS + 5);
						const b = polar(angleOf(i), RADIUS + (i % 3 === 0 ? 11 : 8));

						return (
							<line
								key={value}
								className="pi-knob__tick"
								data-on={i === step || undefined}
								x1={a.x}
								y1={a.y}
								x2={b.x}
								y2={b.y}
							/>
						);
					})}
					{MARKS.map((mark) => {
						const at = polar(angleOf(mark.step), RADIUS + 22);

						return (
							<text
								key={mark.text}
								className="pi-knob__mark"
								x={at.x}
								y={at.y}
								textAnchor="middle"
								dominantBaseline="middle"
							>
								{mark.text}
							</text>
						);
					})}
					<circle
						className="pi-knob__body"
						cx={CENTER}
						cy={CENTER}
						r={RADIUS}
					/>
					<circle
						className="pi-knob__cap"
						cx={CENTER}
						cy={CENTER}
						r={RADIUS - 9}
					/>
					<line
						className="pi-knob__pointer"
						x1={tip.x}
						y1={tip.y}
						x2={pointer.x}
						y2={pointer.y}
					/>
				</svg>
			</div>
			<button
				type="button"
				className="pi-knob__step"
				aria-label="Faster sweep, less time per division"
				disabled={step >= last}
				onClick={() => onStep(clamp(step + 1))}
			>
				<Turn clockwise />
			</button>
			<output className="pi-knob__value" aria-live="polite">
				{label(TIMEBASES[step])}
			</output>
		</div>
	);
}
