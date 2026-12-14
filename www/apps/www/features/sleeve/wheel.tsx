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

const PER_PIXEL = 0.012;
const RIDGE = 12;

export function Wheel({ deck }: { deck: Deck }) {
	const wheel = useRef<HTMLDivElement>(null);
	const ridges = useRef<HTMLDivElement>(null);
	const readout = useRef<HTMLOutputElement>(null);
	const grip = useRef<number | null>(null);

	const follow = useEffectEvent(() => {
		const { fold } = deck;

		if (ridges.current)
			ridges.current.style.transform = `translateX(${(fold / PER_PIXEL) % RIDGE}px)`;
		if (readout.current) readout.current.value = perTurn(fold).toFixed(2);

		wheel.current?.setAttribute("aria-valuenow", fold.toFixed(2));
		wheel.current?.setAttribute(
			"aria-valuetext",
			`${perTurn(fold).toFixed(2)} rows to a turn`,
		);
	});

	useEffect(() => deck.watch(() => follow()), [deck]);

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		event.currentTarget.setPointerCapture(event.pointerId);
		grip.current = event.clientX;
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		if (grip.current === null) return;

		deck.nudge((event.clientX - grip.current) * PER_PIXEL);
		grip.current = event.clientX;
	};

	const onPointerUp = () => {
		grip.current = null;
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const steps: Record<string, number> = {
			ArrowRight: 0.01,
			ArrowUp: 0.01,
			ArrowLeft: -0.01,
			ArrowDown: -0.01,
			PageUp: 0.2,
			PageDown: -0.2,
		};
		const step = steps[event.key];

		if (step === undefined) return;

		event.preventDefault();
		deck.nudge(step);
	};

	return (
		<div className="ns-fine">
			<span className="ns-label" aria-hidden="true">
				Fine
			</span>
			<div
				ref={wheel}
				className="ns-wheel"
				role="slider"
				tabIndex={0}
				aria-label="Row length, fine"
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
				<div ref={ridges} className="ns-wheel__ridges" aria-hidden="true" />
			</div>
			<p className="ns-readout">
				<output ref={readout}>{perTurn(deck.fold).toFixed(2)}</output> rows to a
				turn
			</p>
		</div>
	);
}
