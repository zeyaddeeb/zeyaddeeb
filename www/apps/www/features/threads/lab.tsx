"use client";

import {
	useCallback,
	useDeferredValue,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState,
} from "react";
import { BOLTS, type BoltId, lay, unpack } from "./cloth";
import { CLOTHS, COSTS } from "./cloth-data";
import { Glass } from "./glass";
import { Loom } from "./loom";
import { REQUESTS, type RequestId } from "./requests";
import { RequestSheet } from "./sheet";
import "./threads.css";
import "./phone.css";

type Speed = 1 | 4;

type View = "cloth" | "glass";

const VIEWS: { view: View; label: string }[] = [
	{ view: "cloth", label: "Cloth" },
	{ view: "glass", label: "Pick glass" },
];

const SPEEDS: { speed: Speed; label: string }[] = [
	{ speed: 1, label: "Real time" },
	{ speed: 4, label: "Fast" },
];

function PlayIcon({ playing }: { playing: boolean }) {
	return (
		<svg
			className="tc-play__icon"
			viewBox="0 0 12 12"
			width="12"
			height="12"
			aria-hidden="true"
		>
			{playing ? (
				<path d="M2 1h3v10H2zM7 1h3v10H7z" />
			) : (
				<path d="M2 1l9 5-9 5z" />
			)}
		</svg>
	);
}

export function ThreadsLab() {
	const [id, setId] = useState<RequestId>("rename");
	const [focus, setFocus] = useState<BoltId>("both");
	const [chosen, setChosen] = useState<number | null>(null);
	const [playing, setPlaying] = useState(false);
	const [speed, setSpeed] = useState<Speed>(1);
	const [asking, setAsking] = useState(false);
	const [view, setView] = useState<View>("cloth");
	const last = useRef<number | null>(null);

	const cloth = CLOTHS.find((c) => c.id === id) ?? CLOTHS[0];
	const request = REQUESTS.find((r) => r.id === id) ?? REQUESTS[0];

	const bolts = useMemo(
		() => BOLTS.map((b) => lay(b.id, unpack(cloth, b.id, COSTS.one))),
		[cloth],
	);

	const offset = cloth.promptMs;
	const longest = Math.max(...bolts.map((b) => b.total));
	const total = offset + longest;
	const both = bolts[bolts.length - 1];
	const time = chosen ?? offset + both.total;
	const focused = bolts.find((b) => b.id === focus) ?? both;
	const shown = useDeferredValue(time);

	const frame = useEffectEvent((now: number) => {
		const previous = last.current ?? now;
		last.current = now;
		const next = Math.min(total, time + (now - previous) * speed);
		setChosen(next);
		if (next >= total) setPlaying(false);
	});

	useEffect(() => {
		if (!playing) {
			last.current = null;
			return;
		}
		let raf = 0;
		const loop = (now: number) => {
			frame(now);
			raf = requestAnimationFrame(loop);
		};
		raf = requestAnimationFrame(loop);
		return () => cancelAnimationFrame(raf);
	}, [playing]);

	const pick = (next: RequestId) => {
		setPlaying(false);
		setChosen(null);
		setId(next);
	};

	const scrub = (next: number) => {
		setPlaying(false);
		setChosen(next);
	};

	const toggle = () => {
		if (playing) {
			setPlaying(false);
			return;
		}
		if (time >= total - 1) setChosen(0);
		setPlaying(true);
	};

	const close = useCallback(() => setAsking(false), []);

	return (
		<div className="tc" data-view={view}>
			<div className="tc-weave">
				<fieldset className="tc-plates tc-plates--requests">
					<legend className="sr-only">Request</legend>
					{REQUESTS.map((r) => (
						<button
							key={r.id}
							type="button"
							className="tc-plate"
							aria-pressed={r.id === id}
							onClick={() => pick(r.id)}
						>
							{r.label}
						</button>
					))}
				</fieldset>

				<fieldset className="tc-plates tc-plates--views">
					<legend className="sr-only">View</legend>
					{VIEWS.map((v) => (
						<button
							key={v.view}
							type="button"
							className="tc-plate"
							aria-pressed={view === v.view}
							onClick={() => setView(v.view)}
						>
							{v.label}
						</button>
					))}
				</fieldset>

				<Loom
					bolts={bolts}
					offset={offset}
					total={total}
					time={time}
					focus={focus}
					onTime={scrub}
					onFocus={setFocus}
				/>

				<div className="tc-controls">
					<button
						type="button"
						className="tc-play"
						aria-pressed={playing}
						onClick={toggle}
					>
						<PlayIcon playing={playing} />
						{playing ? "Pause" : "Weave"}
					</button>
					<fieldset className="tc-plates tc-plates--speed">
						<legend className="sr-only">Speed</legend>
						{SPEEDS.map((s) => (
							<button
								key={s.speed}
								type="button"
								className="tc-plate"
								aria-pressed={speed === s.speed}
								onClick={() => setSpeed(s.speed)}
							>
								{s.label}
							</button>
						))}
					</fieldset>
					<p className="tc-caption">
						Both is the server’s own recording. The other three replay the same
						answer and take the server’s measured time for each pass.
					</p>
				</div>
			</div>

			<div className="tc-read">
				<div className="tc-read__inner">
					<div className="tc-ask">
						<p className="tc-eyebrow">Asked</p>
						<p className="tc-ask__text">{request.summary}</p>
						<button
							type="button"
							className="tc-ask__open"
							onClick={() => setAsking(true)}
						>
							Full request
						</button>
					</div>
					<Glass
						bolt={focused}
						text={cloth.text}
						time={shown - offset}
						focus={focus}
						onFocus={setFocus}
					/>
				</div>
			</div>

			<RequestSheet request={request} open={asking} onClose={close} />
		</div>
	);
}
