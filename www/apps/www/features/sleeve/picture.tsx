"use client";

import {
	type PointerEvent,
	useCallback,
	useEffect,
	useEffectEvent,
	useRef,
} from "react";
import { type Deck, type Snapshot, showsSky } from "./deck";
import { SKY } from "./first";
import { say } from "./say";

interface PictureProps {
	deck: Deck;
	state: Snapshot;
}

export function Picture({ deck, state }: PictureProps) {
	const head = useRef<HTMLDivElement>(null);
	const grip = useRef<{ y: number } | null>(null);
	const mount = useCallback(
		(canvas: HTMLCanvasElement) => deck.mount(canvas),
		[deck],
	);

	const follow = useEffectEvent(() => {
		if (head.current)
			head.current.style.transform = `translateX(${deck.playhead * 100}%)`;
	});

	useEffect(() => deck.watch(() => follow()), [deck]);

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		if (event.pointerType === "touch") return;

		event.currentTarget.setPointerCapture(event.pointerId);
		grip.current = { y: event.clientY };
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const last = grip.current;

		if (!last) return;

		const box = event.currentTarget.getBoundingClientRect();
		const part = (event.clientX - box.left) / box.width;
		const across = state.mirrored ? 1 - part : part;

		deck.pull(across * deck.columns, (event.clientY - last.y) / box.height);
		grip.current = { y: event.clientY };
	};

	const onPointerUp = () => {
		grip.current = null;
	};

	const { band, bare, first, looking, ready, swappable } = state;
	const sky = first === "sky";
	const gone = bare && band !== 1;
	const open = ready && !gone && showsSky(state);
	const swaps = ready && swappable && band === 1;

	return (
		<div className="ns-picture">
			<div
				className="ns-picture__sheet"
				data-mirrored={state.mirrored || undefined}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerCancel={onPointerUp}
			>
				<canvas
					ref={mount}
					className="ns-picture__canvas"
					role="img"
					aria-label={`The groove wrapped into rows. ${say(state)}`}
					data-ready={state.ready || undefined}
				/>
				<div ref={head} className="ns-picture__head" aria-hidden="true" />
			</div>
			<div
				className="ns-scope"
				data-shown={(open && looking) || undefined}
				aria-hidden="true"
			>
				<img src={SKY} alt="" width={720} height={480} />
				<span>The real one</span>
			</div>
			<div className="ns-asides">
				<button
					type="button"
					className="ns-button"
					data-shown={swaps || undefined}
					inert={!swaps}
					onClick={() => deck.setFirst(sky ? "circle" : "sky")}
				>
					<span data-shown={!sky || undefined}>Try a better first picture</span>
					<span data-shown={sky || undefined}>Back to the circle</span>
				</button>
				<button
					type="button"
					className="ns-button"
					data-shown={open || undefined}
					inert={!open}
					aria-pressed={looking}
					onClick={() => deck.setLooking(!looking)}
				>
					Look up
				</button>
			</div>
			{gone ? (
				<p className="ns-picture__missing">
					This stretch isn’t here yet. We’re asking the people who own these
					pictures for permission to play them. Picture 1 works: we drew it
					ourselves.
				</p>
			) : null}
		</div>
	);
}
