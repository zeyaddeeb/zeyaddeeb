"use client";

import {
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useEffectEvent,
	useRef,
} from "react";
import { etchMarks } from "@/features/voyager/cover-art";
import type { Deck, Snapshot } from "./deck";
import { bands, LENGTH, RATE } from "./groove-data";
import { bandName } from "./say";

const OUTER = 92;
const INNER = 44;
const LANE = (OUTER - INNER) / bands.length;
const PIVOT = 120.4;
const ARM = 100;
const SLOP = 16;
const MARKS = etchMarks();

const armAngle = (at: number) => {
	const radius = OUTER - (OUTER - INNER) * (at / LENGTH);
	const cosine = (PIVOT ** 2 + ARM ** 2 - radius ** 2) / (2 * PIVOT * ARM);

	return (Math.acos(cosine) * 180) / Math.PI;
};

function Platter({ band, found }: Pick<Snapshot, "band" | "found">) {
	return (
		<svg viewBox="0 0 200 200" aria-hidden="true">
			<circle className="ns-disc__body" cx="100" cy="100" r="97" />
			{bands.map((item, i) => {
				const radius = OUTER - LANE * (i + 0.5);

				return (
					<g
						key={item.start}
						className="ns-disc__lane"
						data-now={i === band || undefined}
						data-found={found.includes(i) || undefined}
					>
						<circle cx="100" cy="100" r={radius + 1.6} />
						<circle cx="100" cy="100" r={radius} />
						<circle cx="100" cy="100" r={radius - 1.6} />
					</g>
				);
			})}
			<circle className="ns-disc__label" cx="100" cy="100" r="32" />
			<path className="ns-disc__half" d="M100 68a32 32 0 0 1 0 64z" />
			<circle className="ns-disc__hole" cx="100" cy="100" r="4" />
		</svg>
	);
}

function Sleeve({ on }: { on: boolean }) {
	return (
		<div className="ns-sleeve" data-on={on || undefined}>
			<svg viewBox="0 0 1000 1000" aria-hidden="true">
				<circle className="ns-sleeve__body" cx="500" cy="500" r="485" />
				<g className="ns-sleeve__etch">
					{MARKS.map((mark) => (
						<path key={mark.d} d={mark.d} strokeWidth={mark.w ?? 3.4} />
					))}
				</g>
			</svg>
		</div>
	);
}

export function Disc({ deck, state }: { deck: Deck; state: Snapshot }) {
	const dial = useRef<HTMLDivElement>(null);
	const platter = useRef<HTMLDivElement>(null);
	const arm = useRef<HTMLDivElement>(null);
	const grip = useRef<{
		angle: number;
		time: number;
		from: [number, number] | null;
	} | null>(null);

	const turn = useEffectEvent(() => {
		if (platter.current)
			platter.current.style.transform = `rotate(${deck.turn}deg)`;
		if (arm.current)
			arm.current.style.transform = `rotate(${armAngle(deck.at)}deg)`;

		dial.current?.setAttribute(
			"aria-valuenow",
			String(Math.round(deck.at / RATE)),
		);
	});

	useEffect(() => deck.watch(() => turn()), [deck]);

	const angleOf = (event: PointerEvent<HTMLDivElement>) => {
		const box = event.currentTarget.getBoundingClientRect();

		return (
			Math.atan2(
				event.clientY - box.top - box.height / 2,
				event.clientX - box.left - box.width / 2,
			) /
			(2 * Math.PI)
		);
	};

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		const touch = event.pointerType === "touch";

		event.currentTarget.setPointerCapture(event.pointerId);
		grip.current = {
			angle: angleOf(event),
			time: event.timeStamp,
			from: touch ? [event.clientX, event.clientY] : null,
		};

		if (!touch) deck.hold();
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const last = grip.current;

		if (!last) return;

		const angle = angleOf(event);
		const time = event.timeStamp;

		if (last.from) {
			const [x, y] = last.from;

			if (Math.hypot(event.clientX - x, event.clientY - y) < SLOP) return;

			deck.hold();
			grip.current = { angle, time, from: null };

			return;
		}

		const turns = ((angle - last.angle + 1.5) % 1) - 0.5;

		deck.spin(turns, (time - last.time) / 1000);
		grip.current = { angle, time, from: null };
	};

	const onPointerUp = () => {
		if (!grip.current) return;

		grip.current = null;
		deck.release();
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const steps: Record<string, () => void> = {
			ArrowRight: () => deck.spin(0.05, 0),
			ArrowUp: () => deck.spin(0.05, 0),
			ArrowLeft: () => deck.spin(-0.05, 0),
			ArrowDown: () => deck.spin(-0.05, 0),
			PageUp: () => deck.drop(Math.min(bands.length - 1, state.band + 1)),
			PageDown: () => deck.drop(Math.max(0, state.band - 1)),
			Home: () => deck.drop(0),
			End: () => deck.drop(bands.length - 1),
		};
		const step = steps[event.key];

		if (!step) return;

		event.preventDefault();
		step();
	};

	return (
		<div className="ns-turntable">
			<div
				ref={dial}
				className="ns-disc"
				role="slider"
				tabIndex={0}
				aria-label="Turn the disc by hand"
				aria-valuemin={0}
				aria-valuemax={Math.round(LENGTH / RATE)}
				aria-valuenow={Math.round(deck.at / RATE)}
				aria-valuetext={`Stretch ${bandName(state.band)}`}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerCancel={onPointerUp}
				onKeyDown={onKeyDown}
			>
				<div ref={platter} className="ns-disc__platter">
					<Platter band={state.band} found={state.found} />
				</div>
			</div>
			<div ref={arm} className="ns-arm" aria-hidden="true" />
			<Sleeve on={state.sleeved} />
		</div>
	);
}
