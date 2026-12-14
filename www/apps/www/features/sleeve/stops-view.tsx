"use client";

import {
	type KeyboardEvent,
	type PointerEvent,
	use,
	useMemo,
	useRef,
	useState,
} from "react";
import { STOPS } from "./groove";
import { FACTS } from "./groove-data";
import { dots, jump, type Stop, spread, steady, wobble } from "./stops";

const FROM = -220;
const TO = 760;
const REACH = 9;
const SHAKE = 0.45;
const ENOUGH = 5;
const WAIT_FROM = 0.2;
const WAIT_TO = 1.4;

let cached: Promise<Stop[]> | null = null;

const load = () => {
	cached ??= fetch(STOPS)
		.then((reply) => (reply.ok ? reply.json() : []))
		.catch(() => []);

	return cached;
};

const x = (ms: number) => ((ms - FROM) / (TO - FROM)) * 100;
const lane = (off: number) => 50 - (off / REACH) * 46;
const shake = (off: number) => 50 - (off / SHAKE) * 46;
const fixed = (value: number) => value.toFixed(2);
const along = (wait: number) =>
	Math.min(
		100,
		Math.max(0, ((wait - WAIT_FROM) / (WAIT_TO - WAIT_FROM)) * 100),
	);

const points = (line: { ms: number; off: number }[], y: typeof lane) =>
	line
		.filter(({ off }) => Math.abs(off) < REACH)
		.map(({ ms, off }) => `M${fixed(x(ms))} ${fixed(y(off))}h0`)
		.join("");

const curve = (stop: Stop) =>
	wobble(stop)
		.filter(({ ms, off }) => ms > 40 && Math.abs(off) < SHAKE)
		.map(
			({ ms, off }, i) =>
				`${i ? "L" : "M"}${fixed(x(ms))} ${fixed(shake(off))}`,
		)
		.join("");

function Lane({
	name,
	line,
	side,
}: {
	name: string;
	line: string;
	side: string;
}) {
	return (
		<div className="ns-lane" data-side={side}>
			<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
				<path className="ns-lane__stop" d={`M${fixed(x(0))} 0V100`} />
				<path className="ns-lane__ticks" d={line} />
			</svg>
			<span className="ns-label">{name}</span>
		</div>
	);
}

function Picker({
	count,
	index,
	onPick,
}: {
	count: number;
	index: number;
	onPick: (index: number) => void;
}) {
	const held = useRef(false);
	const clamp = (value: number) => Math.min(count - 1, Math.max(0, value));

	const pick = (event: PointerEvent<HTMLDivElement>) => {
		const box = event.currentTarget.getBoundingClientRect();
		const part = (event.clientX - box.left) / box.width;

		onPick(clamp(Math.round(part * (count - 1))));
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const steps: Record<string, number> = {
			ArrowRight: 1,
			ArrowUp: 1,
			ArrowLeft: -1,
			ArrowDown: -1,
			PageUp: 10,
			PageDown: -10,
			Home: -count,
			End: count,
		};
		const step = steps[event.key];

		if (step === undefined) return;

		event.preventDefault();
		onPick(clamp(index + step));
	};

	return (
		<div
			className="ns-picker"
			role="slider"
			tabIndex={0}
			aria-label="Which stop"
			aria-valuemin={1}
			aria-valuemax={count}
			aria-valuenow={index + 1}
			onPointerDown={(event) => {
				event.currentTarget.setPointerCapture(event.pointerId);
				held.current = true;
				pick(event);
			}}
			onPointerMove={(event) => {
				if (held.current) pick(event);
			}}
			onPointerUp={() => {
				held.current = false;
			}}
			onPointerCancel={() => {
				held.current = false;
			}}
			onKeyDown={onKeyDown}
		>
			<span className="ns-picker__track" />
			<span
				className="ns-picker__at"
				style={{ transform: `translateX(${(index / (count - 1)) * 100}%)` }}
			>
				<i />
			</span>
		</div>
	);
}

function Turn({ stops, index }: { stops: Stop[]; index: number }) {
	const [tries, setTries] = useState<number[]>([]);
	const [since, setSince] = useState<number | null>(null);
	const theirs = useMemo(
		() =>
			stops
				.map(
					({ wait }, i) =>
						`M${fixed(along(wait))} ${fixed(12 + ((i * 37) % 76))}h0`,
				)
				.join(""),
		[stops],
	);

	const press = (at: number) => {
		if (since === null) {
			setSince(at);

			return;
		}

		setTries((list) => [...list, (at - since) / 1000].slice(-24));
		setSince(null);
	};

	const left = ENOUGH - tries.length;

	return (
		<div className="ns-turn">
			<div className="ns-turn__waits">
				<svg
					viewBox="0 0 100 100"
					preserveAspectRatio="none"
					aria-hidden="true"
				>
					<path className="ns-turn__theirs" d={theirs} />
					<path
						className="ns-turn__now"
						d={`M${fixed(along(stops[index].wait))} 4V96`}
					/>
					<path
						className="ns-turn__yours"
						d={tries
							.map(
								(wait, i) => `M${fixed(along(wait))} ${14 + ((i * 29) % 74)}h0`,
							)
							.join("")}
					/>
				</svg>
				<span className="ns-label">From stop to beep</span>
			</div>
			<div className="ns-turn__try">
				<button
					type="button"
					className="ns-button"
					data-running={since !== null || undefined}
					onClick={(event) => press(event.timeStamp)}
				>
					<span data-shown={since === null || undefined}>Start the tape</span>
					<span data-shown={since !== null || undefined}>Beep</span>
				</button>
				<p aria-live="polite">
					{left > 0
						? `Now you: start it, then beep when it feels ready. ${left} more to compare.`
						: `Yours spread by ${Math.round(spread(tries) * 1000)} ms, theirs by ${Math.round(FACTS.waitSpread * 1000)}. A timer’s would hardly spread at all.`}
				</p>
			</div>
		</div>
	);
}

export function StopsView() {
	const stops = use(load());
	const [index, setIndex] = useState(() =>
		Math.max(
			0,
			stops.findIndex((stop) => steady(stop) && Math.abs(jump(stop)) > 5),
		),
	);
	const curves = useMemo(() => stops.map(curve).join(""), [stops]);
	const stop = stops[index];

	if (!stop)
		return (
			<p className="ns-stops__missing">The timings didn’t load. Try again.</p>
		);

	const clear = steady(stop);
	const size = Math.abs(jump(stop)).toFixed(1);

	return (
		<div className="ns-stops">
			<section className="ns-stops__one" aria-label="One stop">
				<Lane
					name={`Side ${stop.side}, before picture ${stop.frame}`}
					side={stop.side}
					line={points(dots(stop.own), lane)}
				/>
				<Lane
					name={`Side ${stop.side === "one" ? "two" : "one"}, same moment`}
					side={stop.side === "one" ? "two" : "one"}
					line={points(dots(stop.other), lane)}
				/>
				<div className="ns-stops__pick">
					<button
						type="button"
						className="ns-button"
						aria-label="Previous stop"
						disabled={index === 0}
						onClick={() => setIndex(index - 1)}
					>
						<svg viewBox="0 0 16 16" aria-hidden="true">
							<path d="M11.5 2.5v11L3 8z" />
						</svg>
					</button>
					<Picker count={stops.length} index={index} onPick={setIndex} />
					<button
						type="button"
						className="ns-button"
						aria-label="Next stop"
						disabled={index === stops.length - 1}
						onClick={() => setIndex(index + 1)}
					>
						<svg viewBox="0 0 16 16" aria-hidden="true">
							<path d="M4.5 2.5v11L13 8z" />
						</svg>
					</button>
				</div>
				<p className="ns-stops__say">
					{clear
						? `Stop ${index + 1} of ${stops.length}. One side’s clock jumps ${size} ms. The other ticks straight through, so each side was taped on its own.`
						: `Stop ${index + 1} of ${stops.length}. The clock jumps ${size} ms. The other side is hard to read here: it was between pictures too.`}
				</p>
			</section>
			<section className="ns-stops__all" aria-label="Every stop at once">
				<div className="ns-shake">
					<svg
						viewBox="0 0 100 100"
						preserveAspectRatio="none"
						aria-hidden="true"
					>
						<path className="ns-lane__stop" d={`M${fixed(x(0))} 0V100`} />
						<path className="ns-shake__all" d={curves} />
						<path className="ns-shake__now" d={curve(stop)} />
					</svg>
					<span className="ns-label">All {stops.length} at once</span>
				</div>
				<p className="ns-stops__say">
					After each stop the tape shakes the same way and settles in a third of
					a second. Both sides do it, so it was probably one machine.
				</p>
			</section>
			<Turn stops={stops} index={index} />
		</div>
	);
}
