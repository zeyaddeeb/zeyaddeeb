"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import { Ledger, Modes, Readout, Run } from "./panel";
import { choose, reduction } from "./penrose";
import { RoomView } from "./room-view";
import { Strip } from "./strip";
import {
	type Amps,
	BODIES,
	bits,
	CANDLE,
	change,
	history,
	look,
	readingOf,
	TICKS,
	tick,
} from "./universe";
import { detail, type Mode, NAMES, sentence, unit } from "./words";
import "./once.css";
import "./phone.css";

interface Now {
	id: number;
	t: number;
}

export function OnceLab() {
	const origin = useMemo(() => history(), []);
	const [state, setState] = useState<Amps>(origin);
	const [clock, setClock] = useState<number | null>(null);
	const [reading, setReading] = useState(0);
	const [mode, setMode] = useState<Mode>("wheeler");
	const [now, setNow] = useState<number | null>(null);
	const [nows, setNows] = useState<Now[]>([]);
	const [run, setRun] = useState({
		ticks: 0,
		step: 0,
		change: 0,
		running: false,
	});
	const counter = useRef(0);
	const frame = useRef(0);
	const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");

	useEffect(() => () => cancelAnimationFrame(frame.current), []);

	const view = useMemo(
		() => look(state, clock, reading),
		[state, clock, reading],
	);

	const whole = useMemo(() => look(state, null, 0).marginals, [state]);

	const kept = useMemo(
		() =>
			mode === "penrose" && now !== null
				? look(state, clock, reading, now)
				: null,
		[mode, state, clock, reading, now],
	);

	const gravity = useMemo(
		() => (mode === "penrose" ? reduction(view.branches) : null),
		[mode, view],
	);

	const ledger = useMemo(
		() => BODIES.map((body, j) => ({ part: body.part, ...bits(origin, j) })),
		[origin],
	);

	const collapse = (j: number | null, r: number) => {
		const v = look(state, j, r);
		const t = choose(v.marginals[CANDLE], Math.random());
		counter.current += 1;
		const id = counter.current;
		setNow(t);
		setNows((list) => [...list.slice(-11), { id, t }]);
	};

	const pick = (j: number) => {
		if (clock === j) return reading;
		const r = readingOf(kept ?? view, j);
		setClock(j);
		setReading(r);
		if (mode === "penrose") collapse(j, r);
		return r;
	};

	const set = (j: number, r: number) => {
		if (clock === j && reading === r) return;
		setClock(j);
		setReading(r);
		if (mode === "penrose") collapse(j, r);
	};

	const switchMode = (next: Mode) => {
		if (next === mode) return;
		setMode(next);
		if (next === "penrose") collapse(clock, reading);
		else {
			setNow(null);
			setNows([]);
		}
	};

	const letTimePass = () => {
		if (run.running) return;
		if (reduced) {
			let s = state;
			for (let i = 0; i < TICKS; i++) s = tick(s);
			setState(s);
			setRun((r) => ({
				ticks: r.ticks + TICKS,
				step: 0,
				change: Math.max(r.change, change(s, origin)),
				running: false,
			}));
			return;
		}
		let s = state;
		let n = 0;
		setRun((r) => ({ ...r, step: 0, running: true }));
		const step = () => {
			s = tick(s);
			n += 1;
			const moved = change(s, origin);
			setState(s);
			setRun((r) => ({
				ticks: r.ticks + 1,
				step: n,
				change: Math.max(r.change, moved),
				running: n < TICKS,
			}));
			if (n < TICKS) frame.current = requestAnimationFrame(step);
		};
		frame.current = requestAnimationFrame(step);
	};

	const eyebrow =
		clock === null
			? "No clock"
			: `Clock · ${NAMES[clock]} · ${detail(clock, reading)}`;
	const shown = kept ?? view;
	const count = mode === "penrose" ? 1 : Math.round(view.moments);

	return (
		<div className="ea" data-mode={mode} data-clock={clock ?? "none"}>
			<RoomView
				marginals={shown.marginals}
				ghost={whole}
				haunted={clock !== null || kept !== null}
				label={`A candle, a pendulum, a spinning top and a stone, drawn as a long exposure of ${count === 1 ? "one moment" : `${count} moments at once`}${clock === null ? "" : `, with the ${NAMES[clock].toLowerCase()} as the clock`}.`}
				clock={clock}
				reading={reading}
				names={NAMES}
				onPick={pick}
				onSet={set}
			>
				<Strip
					branches={view.branches}
					now={mode === "penrose" ? now : null}
					nows={nows}
					sweep={run.running ? run.step / TICKS : null}
				/>
			</RoomView>
			<div className="ea-side">
				<Modes mode={mode} onMode={switchMode} />
				<Readout
					mode={mode}
					eyebrow={eyebrow}
					count={count}
					unit={unit(mode, view)}
					sentence={sentence(mode, clock, reading, view, gravity, now)}
					onAgain={() => collapse(clock, reading)}
				/>
				<Ledger rows={ledger} clock={clock} onPick={pick} />
				<Run
					ticks={run.ticks}
					change={run.change}
					running={run.running}
					onRun={letTimePass}
				/>
			</div>
		</div>
	);
}
