"use client";

import {
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useEffectEvent,
	useRef,
} from "react";
import type { Deck } from "./deck";
import { LONGEST, perTurn, SHORTEST } from "./fold";
import { bands } from "./groove-data";

const LEAD = 40;
const SPAN = LONGEST + LEAD * 2;
const HALF = 0.2;

const draw = (
	context: CanvasRenderingContext2D,
	samples: Float32Array,
	start: number,
	color: string,
	width: number,
	height: number,
	ratio: number,
) => {
	const base = Math.floor(start);
	const part = start - base;
	const step = width / SPAN;

	context.beginPath();

	for (let i = 0; i <= SPAN; i++) {
		const at = base + i;
		const value =
			at < 0 || at + 1 >= samples.length
				? 0
				: samples[at] * (1 - part) + samples[at + 1] * part;
		const y =
			height / 2 -
			(Math.max(-HALF, Math.min(HALF, value)) / HALF) * height * 0.46;

		if (i) context.lineTo(i * step, y);
		else context.moveTo(0, y);
	}

	context.strokeStyle = color;
	context.lineWidth = 1.5 * ratio;
	context.lineJoin = "round";
	context.stroke();
};

export function Caliper({ deck }: { deck: Deck }) {
	const strip = useRef<HTMLDivElement>(null);
	const canvas = useRef<HTMLCanvasElement>(null);
	const leg = useRef<HTMLDivElement>(null);
	const grip = useRef<{ x: number; fold: number } | null>(null);
	const drawn = useRef("");

	const follow = useEffectEvent(() => {
		const { fold } = deck;
		const element = strip.current;
		const surface = canvas.current;
		const samples = deck.samples;

		if (leg.current)
			leg.current.style.transform = `translateX(${((fold + LEAD) / SPAN) * 100}%)`;

		element?.setAttribute("aria-valuenow", fold.toFixed(2));
		element?.setAttribute(
			"aria-valuetext",
			`${perTurn(fold).toFixed(2)} rows to a turn`,
		);

		const key = `${deck.snapshot.band} ${fold} ${surface?.width} ${Boolean(samples)}`;

		if (!surface || !samples || drawn.current === key) return;

		const context = surface.getContext("2d");

		if (!context) return;

		drawn.current = key;

		const { width, height } = surface;
		const ratio = window.devicePixelRatio || 1;
		const start = bands[deck.snapshot.band].anchor - 30 - LEAD;

		context.clearRect(0, 0, width, height);
		draw(context, samples, start, "#f9f8f2", width, height, ratio);
		context.globalAlpha = 0.9;
		draw(context, samples, start + fold, "#e83025", width, height, ratio);
		context.globalAlpha = 1;
	});

	useEffect(() => deck.watch(() => follow()), [deck]);

	useEffect(() => {
		const surface = canvas.current;

		if (!surface) return;

		const observer = new ResizeObserver(([entry]) => {
			const ratio = Math.min(2, window.devicePixelRatio || 1);
			const width = Math.round(entry.contentRect.width * ratio);
			const height = Math.round(entry.contentRect.height * ratio);

			if (surface.width === width && surface.height === height) return;

			surface.width = width;
			surface.height = height;
			drawn.current = "";
			follow();
		});

		observer.observe(surface);

		return () => observer.disconnect();
	}, []);

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		event.currentTarget.setPointerCapture(event.pointerId);
		grip.current = { x: event.clientX, fold: deck.fold };
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const start = grip.current;

		if (!start) return;

		const width = event.currentTarget.getBoundingClientRect().width;

		deck.tune(start.fold + ((event.clientX - start.x) / width) * SPAN);
	};

	const onPointerUp = () => {
		grip.current = null;
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const steps: Record<string, number> = {
			ArrowRight: 1,
			ArrowUp: 1,
			ArrowLeft: -1,
			ArrowDown: -1,
			PageUp: 20,
			PageDown: -20,
			Home: SHORTEST - LONGEST,
			End: LONGEST - SHORTEST,
		};
		const step = steps[event.key];

		if (step === undefined) return;

		event.preventDefault();
		deck.nudge(step);
	};

	return (
		<div
			ref={strip}
			className="ns-caliper"
			role="slider"
			tabIndex={0}
			aria-label="Row length"
			aria-valuemin={SHORTEST}
			aria-valuemax={LONGEST}
			aria-valuenow={Number(deck.fold.toFixed(2))}
			aria-valuetext={`${perTurn(deck.fold).toFixed(2)} rows to a turn`}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onKeyDown={onKeyDown}
		>
			<div className="ns-caliper__wave" aria-hidden="true">
				<canvas ref={canvas} />
			</div>
			<div
				className="ns-caliper__leg ns-caliper__leg--fixed"
				style={{ transform: `translateX(${(LEAD / SPAN) * 100}%)` }}
				aria-hidden="true"
			/>
			<div
				ref={leg}
				className="ns-caliper__leg"
				style={{
					transform: `translateX(${((deck.fold + LEAD) / SPAN) * 100}%)`,
				}}
				aria-hidden="true"
			>
				<span className="ns-caliper__grip" />
			</div>
		</div>
	);
}
