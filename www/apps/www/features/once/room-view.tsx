"use client";

import {
	type CSSProperties,
	type KeyboardEvent,
	type PointerEvent,
	type ReactNode,
	useEffect,
	useEffectEvent,
	useRef,
} from "react";
import { fitCanvas } from "@/lib/canvas";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import { type Palette, readPalette } from "./colors";
import {
	BOB_REACH,
	bobAt,
	CENTERS,
	DISC,
	drawRoom,
	flameCenter,
	PIVOT,
	PIXELS_PER_LEVEL,
	ROOM,
	ZONES,
} from "./room";
import { BODIES, FACES, swing, TICKS } from "./universe";

const FADE_MS = 180;
const TOP_STEP = 46;

interface Drag {
	j: number;
	id: number;
	x0: number;
	y0: number;
	r0: number;
	live: boolean;
}

interface Shown {
	marginals: Float64Array[];
	presence: number;
}

interface RoomViewProps {
	marginals: Float64Array[];
	ghost: Float64Array[];
	haunted: boolean;
	label: string;
	clock: number | null;
	reading: number;
	names: string[];
	onPick: (j: number) => number;
	onSet: (j: number, reading: number) => void;
	children?: ReactNode;
}

const clamp = (x: number, lo: number, hi: number) =>
	Math.min(hi, Math.max(lo, x));

const mod = (a: number, n: number) => ((a % n) + n) % n;

function readingFrom(j: number, r0: number, dx: number, dy: number) {
	const body = BODIES[j];
	if (body.part === "candle")
		return clamp(Math.round(r0 + dy / PIXELS_PER_LEVEL), 0, TICKS - 1);
	if (body.part === "pendulum") {
		const start = bobAt(body.readings[r0][0]).x - PIVOT.x;
		const u = clamp((start + dx) / BOB_REACH, -1, 1);
		let best = r0;
		let gap = Number.POSITIVE_INFINITY;
		body.readings.forEach((r, i) => {
			const g = Math.abs(swing(r[0]) - u);
			if (g < gap) {
				gap = g;
				best = i;
			}
		});
		return best;
	}
	if (body.part === "top") return mod(r0 - Math.round(dx / TOP_STEP), FACES);
	return r0;
}

function handAt(j: number | null, reading: number) {
	if (j === null) return null;
	const body = BODIES[j];
	if (body.part === "candle") return flameCenter(reading);
	if (body.part === "pendulum") return bobAt(body.readings[reading][0]);
	if (body.part === "top") return { x: DISC.x, y: DISC.y - DISC.r - 12 };
	return null;
}

const place = (x: number, y: number) =>
	({ "--hx": x.toFixed(2), "--hy": y.toFixed(2) }) as CSSProperties;

export function RoomView({
	marginals,
	ghost,
	haunted,
	label,
	clock,
	reading,
	names,
	onPick,
	onSet,
	children,
}: RoomViewProps) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const view = useRef<HTMLDivElement>(null);
	const shown = useRef<Shown | null>(null);
	const palette = useRef<Palette | null>(null);
	const size = useRef({ width: 0, dpr: 1 });
	const drag = useRef<Drag | null>(null);
	const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
	const dark = useMediaQuery("(prefers-color-scheme: dark)");

	const paint = useEffectEvent((s: Shown) => {
		const ctx = canvas.current?.getContext("2d");
		if (!ctx || !palette.current || size.current.width === 0) return;
		const cssScale = size.current.width / ROOM.width;
		drawRoom(
			ctx,
			cssScale * size.current.dpr,
			cssScale,
			palette.current,
			s.marginals,
			ghost,
			s.presence,
		);
	});

	const latest = useEffectEvent(
		(): Shown => shown.current ?? { marginals, presence: haunted ? 1 : 0 },
	);

	useEffect(() => {
		if (view.current) palette.current = readPalette(view.current);
		paint(latest());
	}, [dark]);

	useEffect(() => {
		const el = canvas.current;
		if (!el) return;
		const observer = new ResizeObserver(([entry]) => {
			const width = entry.contentRect.width;
			const dpr = fitCanvas(el, width, (width * ROOM.height) / ROOM.width, 3);
			size.current = { width, dpr };
			paint(latest());
		});
		observer.observe(el);
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		const from = shown.current;
		const target: Shown = { marginals, presence: haunted ? 1 : 0 };
		if (!from || reduced) {
			shown.current = target;
			paint(target);
			return;
		}
		const start = performance.now();
		let raf = 0;
		const frame = (now: number) => {
			const k = Math.min(1, (now - start) / FADE_MS);
			const e = 1 - (1 - k) ** 3;
			const mix: Shown = {
				marginals: marginals.map((to, j) => {
					const out = new Float64Array(to.length);
					for (let i = 0; i < to.length; i++)
						out[i] = from.marginals[j][i] + (to[i] - from.marginals[j][i]) * e;
					return out;
				}),
				presence: from.presence + (target.presence - from.presence) * e,
			};
			shown.current = mix;
			paint(mix);
			if (k < 1) raf = requestAnimationFrame(frame);
		};
		raf = requestAnimationFrame(frame);
		return () => cancelAnimationFrame(raf);
	}, [marginals, haunted, reduced]);

	const scaleNow = () =>
		(view.current?.getBoundingClientRect().width ?? ROOM.width) / ROOM.width;

	const start = (j: number, e: PointerEvent<HTMLElement>, live: boolean) => {
		drag.current = {
			j,
			id: e.pointerId,
			x0: e.clientX,
			y0: e.clientY,
			r0: live ? onPick(j) : -1,
			live,
		};
		if (live) e.currentTarget.setPointerCapture(e.pointerId);
	};

	const zoneDown = (j: number) => (e: PointerEvent<HTMLElement>) => {
		if (BODIES[j].part === "stone") return;
		start(j, e, e.pointerType === "mouse");
		if (e.pointerType === "mouse") e.preventDefault();
	};

	const handDown = (e: PointerEvent<HTMLElement>) => {
		if (clock === null) return;
		e.stopPropagation();
		e.preventDefault();
		start(clock, e, true);
	};

	const move = (e: PointerEvent<HTMLElement>) => {
		const d = drag.current;
		if (!d || d.id !== e.pointerId) return;
		const scale = scaleNow();
		const dx = (e.clientX - d.x0) / scale;
		const dy = (e.clientY - d.y0) / scale;
		if (!d.live) {
			if (Math.hypot(dx, dy) * scale < 8) return;
			if (Math.abs(dx) <= Math.abs(dy)) {
				drag.current = null;
				return;
			}
			e.currentTarget.setPointerCapture(e.pointerId);
			d.r0 = onPick(d.j);
			d.live = true;
		}
		onSet(d.j, readingFrom(d.j, d.r0, dx, dy));
	};

	const end = (e: PointerEvent<HTMLElement>) => {
		if (drag.current?.id === e.pointerId) drag.current = null;
	};

	const key = (j: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
		const by =
			e.key === "ArrowRight" || e.key === "ArrowUp"
				? 1
				: e.key === "ArrowLeft" || e.key === "ArrowDown"
					? -1
					: 0;
		if (by === 0) return;
		e.preventDefault();
		const r0 = onPick(j);
		const body = BODIES[j];
		const next =
			body.part === "top"
				? mod(r0 + by, FACES)
				: clamp(r0 + by, 0, body.readings.length - 1);
		onSet(j, next);
	};

	const hand = handAt(clock, reading);
	const mark = clock === null ? null : CENTERS[BODIES[clock].part];

	return (
		<div className="ea-room">
			<div className="ea-room__view" ref={view}>
				<canvas
					ref={canvas}
					className="ea-room__canvas"
					role="img"
					aria-label={label}
				/>
				{BODIES.map((body, j) => {
					const z = ZONES[body.part];
					return (
						<div
							key={body.part}
							className="ea-zone"
							data-part={body.part}
							aria-hidden="true"
							style={{
								left: `${(z.x / ROOM.width) * 100}%`,
								top: `${(z.y / ROOM.height) * 100}%`,
								width: `${(z.width / ROOM.width) * 100}%`,
								height: `${(z.height / ROOM.height) * 100}%`,
							}}
							onPointerDown={zoneDown(j)}
							onPointerMove={move}
							onPointerUp={end}
							onPointerCancel={end}
							onClick={() => onPick(j)}
						/>
					);
				})}
				<div
					className="ea-hand"
					aria-hidden="true"
					data-on={hand !== null}
					style={place(hand?.x ?? 0, hand?.y ?? 0)}
					onPointerDown={handDown}
					onPointerMove={move}
					onPointerUp={end}
					onPointerCancel={end}
				/>
			</div>
			<div className="ea-names">
				{BODIES.map((body, j) => (
					<button
						key={body.part}
						type="button"
						className="ea-name"
						aria-pressed={clock === j}
						aria-keyshortcuts="ArrowLeft ArrowRight"
						style={{ "--x": CENTERS[body.part] / ROOM.width } as CSSProperties}
						onClick={() => onPick(j)}
						onKeyDown={key(j)}
					>
						{names[j]}
					</button>
				))}
				<span
					className="ea-names__mark"
					aria-hidden="true"
					data-on={mark !== null}
					style={{ "--x": (mark ?? 0) / ROOM.width } as CSSProperties}
				/>
			</div>
			{children}
		</div>
	);
}
