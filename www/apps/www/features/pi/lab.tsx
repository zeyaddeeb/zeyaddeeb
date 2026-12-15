"use client";

import {
	type PointerEvent,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { useReducedMotion } from "@/lib/hooks/use-animation-activity";
import { useWasm } from "@/lib/hooks/use-wasm";
import { whenIdle } from "@/lib/when-idle";
import { type Anchor, BoardScene, type BoardState, type Packet } from "./board";
import {
	Capture,
	isRp1,
	KIND,
	LEVEL,
	type Model,
	PIN,
	RUN,
	type Trigger,
	UNIT,
} from "./capture";
import { Knob } from "./knob";
import { imageBytes } from "./program";
import { BusLog, Printed, Registers } from "./registers";
import { draw, type Palette } from "./scope";
import { createStore, EMPTY, type Store, snapshot } from "./snapshot";
import { SourceView } from "./source-view";
import { clockReading, index, TIMEBASES } from "./timebase";
import "./pi.css";
import "./phone.css";

const TRIGGERS: { id: Trigger; label: string; hint: string }[] = [
	{
		id: "led",
		label: "LED edge",
		hint: "Jump to the next time GPIO17 changes",
	},
	{ id: "uart", label: "UART byte", hint: "Jump to the next byte on TXD" },
	{
		id: "wake",
		label: "Wake",
		hint: "Jump to the next time core 0 wakes from wfe",
	},
	{ id: "free", label: "Free run", hint: "Never skip quiet time" },
];

type Tab = "board" | "source" | "registers" | "bus";

const TABS: { id: Tab; label: string }[] = [
	{ id: "board", label: "Board" },
	{ id: "source", label: "Source" },
	{ id: "registers", label: "Registers" },
	{ id: "bus", label: "Bus" },
];

const LABELS: Record<Anchor["id"], string> = {
	soc: "BCM2712, four Cortex-A76",
	rp1: "RP1, the I/O chip",
	link: "PCIe 2.0 ×4",
	led: "GPIO17 LED",
	act: "ACT",
	header: "40-pin header",
};

const MAX_STEP_SECONDS = 0.1;

function readPalette(node: HTMLElement): Palette {
	const style = getComputedStyle(node);
	const read = (name: string, fallback: string) =>
		style.getPropertyValue(name).trim() || fallback;

	return {
		back: read("--pi-back", "#161615"),
		paper: read("--paper", "#f9f8f2"),
		red: read("--red", "#e83025"),
		blue: read("--blue", "#0089c8"),
		yellow: read("--yellow", "#ffbc00"),
		green: read("--pi-green", "#46b35a"),
	};
}

function settle(
	anchor: Anchor,
	stage: { width: number; height: number; tags: Map<string, number> },
) {
	const width = stage.tags.get(anchor.id) ?? 0;
	const room = stage.width;
	const left = anchor.id === "led" || anchor.id === "act";
	const above = anchor.id === "header" || (left && anchor.x < width + 14);
	const [low, high] = above
		? [width / 2 + 4, room - width / 2 - 4]
		: left
			? [width + 14, room - 4]
			: [-6, room - width - 14];

	return {
		x: Math.min(Math.max(anchor.x, low), Math.max(low, high)),
		y: Math.min(Math.max(anchor.y, above ? 40 : 14), stage.height - 14),
		side: above ? "above" : left ? "left" : "right",
	};
}

function boardState(
	capture: Capture,
	window: number,
	glow: { link: number; txd: number },
): BoardState {
	const t = capture.playhead;
	const from = t - window;
	const packets: Packet[] = [];
	let active = false;
	const records = capture.bus[0];

	for (
		let i = Math.max(0, records.lower(t - capture.tps * 5e-6));
		i < records.count;
		i++
	) {
		const start = records.time(i);

		if (start > t) break;

		const unit = records.get(i, 8);
		const kind = records.get(i, 6);

		if (!isRp1(unit) || kind === KIND.fetch) continue;

		const service = records.get(i, 1);
		const end = records.get(i, 2);
		const last = kind === KIND.read ? end : service;

		if (last >= from) active = true;

		if (t < service)
			packets.push({
				at: (t - start) / (service - start || 1),
				kind: kind === KIND.read ? 1 : 0,
			});
		else if (kind === KIND.read && t < end)
			packets.push({ at: 1 - (t - service) / (end - service || 1), kind: 2 });
	}

	const uart = capture.uart(UNIT.rp1Uart);
	let sending = false;

	for (let i = Math.max(0, uart.lower(from) - 1); i < uart.count; i++) {
		const start = uart.time(i);

		if (start > t) break;

		const end = start + uart.get(i, 1) * (uart.get(i, 3) || 10);

		if (end >= from) sending = true;
	}

	glow.link = active ? 1 : glow.link * 0.86;
	glow.txd = sending ? 1 : glow.txd * 0.86;

	const lit = (id: number) => (capture.level(id, t) === LEVEL.high ? 1 : 0);

	return {
		led: lit(PIN.led),
		act: lit(PIN.act),
		txd: glow.txd,
		link: glow.link,
		packets,
		cores: capture.states.map((_, core) => {
			const state = capture.state(core, t);

			if (state === RUN.running) return 1;
			if (state === RUN.waitEvent || state === RUN.waitInterrupt) return 0.18;
			return 0;
		}),
	};
}

function Readout({
	store,
	perDivision,
}: {
	store: Store;
	perDivision: number;
}) {
	const snap = useSyncExternalStore(store.subscribe, store.get, () => EMPTY);
	const slower = Math.round(1 / perDivision);

	return (
		<div className="pi-readout">
			<p className="pi-readout__clock">
				<span className="pi-label">Time since reset</span>
				<span className="pi-readout__time">{clockReading(snap.time)}</span>
			</p>
			<p className="pi-readout__rate">
				{slower <= 1
					? "Real time, one division a second"
					: `${slower.toLocaleString("en-US")} times slower than real time`}
			</p>
		</div>
	);
}

export function PiLab() {
	const { wasm, error } = useWasm();
	const reduced = useReducedMotion();
	const [step, setStep] = useState(() => index(1e-6));
	const [trigger, setTrigger] = useState<Trigger>("led");
	const [running, setRunning] = useState(true);
	const [generation, setGeneration] = useState(0);
	const [tab, setTab] = useState<Tab>("board");
	const [capture, setCapture] = useState<Capture | null>(null);
	const store = useMemo(createStore, []);
	const root = useRef<HTMLDivElement>(null);
	const scopeBox = useRef<HTMLDivElement>(null);
	const scopeCanvas = useRef<HTMLCanvasElement>(null);
	const boardBox = useRef<HTMLDivElement>(null);
	const boardCanvas = useRef<HTMLCanvasElement>(null);
	const labels = useRef(new Map<string, HTMLElement>());
	const stage = useRef({
		width: 1,
		height: 1,
		tags: new Map<string, number>(),
	});
	const yaw = useRef({
		value: 0,
		grab: null as null | { x: number; value: number },
	});
	const perDivision = TIMEBASES[step];

	useEffect(() => {
		if (!wasm) return;

		const pi = new wasm.Pi5(imageBytes());
		const model = JSON.parse(wasm.pi_model()) as Model;

		setCapture(new Capture(pi, model));
		store.set(EMPTY);

		return () => {
			setCapture(null);
			pi.free();
		};
	}, [wasm, generation, store]);

	useEffect(() => {
		if (reduced) setRunning(false);
	}, [reduced]);

	const tick = useEffectEvent(
		(
			wall: number,
			scope: {
				ctx: CanvasRenderingContext2D;
				width: number;
				height: number;
				ratio: number;
				palette: Palette;
			},
			board: BoardScene | null,
			glow: { link: number; txd: number },
			publish: { at: number; pc: number | null },
		) => {
			if (!capture) return;

			if (running)
				capture.advance(Math.min(wall, MAX_STEP_SECONDS), perDivision, trigger);

			const compact = scope.width < 560;

			draw(
				scope.ctx,
				capture,
				{
					width: scope.width,
					height: scope.height,
					ratio: scope.ratio,
					perDivision,
					playhead: capture.playhead,
					compact,
				},
				scope.palette,
			);

			if (board) {
				const window = Math.max(wall, 1 / 60) * perDivision * capture.tps;
				const anchors = board.draw(
					boardState(capture, window, glow),
					yaw.current.value,
				);

				if (anchors)
					for (const anchor of anchors) {
						const node = labels.current.get(anchor.id);

						if (!node) continue;

						const { x, y, side } = settle(anchor, stage.current);

						if (node.dataset.side !== side) node.dataset.side = side;
						node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
					}
			}

			const now = performance.now();
			const pcIndex = capture.current(0, capture.playhead);
			const pc =
				pcIndex === null ? null : capture.instructions[0].get(pcIndex, 2);

			if (
				now - publish.at > 120 ||
				(pc !== publish.pc && now - publish.at > 40)
			) {
				publish.at = now;
				publish.pc = pc;
				store.set(
					snapshot(capture, perDivision * capture.tps * 0.6, store.get()),
				);
			}
		},
	);

	useEffect(() => {
		const canvas = scopeCanvas.current;
		const box = scopeBox.current;
		const node = root.current;

		if (!canvas || !box || !node) return;

		const ctx = canvas.getContext("2d");

		if (!ctx) return;

		const palette = readPalette(node);
		const scope = { ctx, width: 1, height: 1, ratio: 1, palette };
		const glow = { link: 0, txd: 0 };
		const publish = { at: 0, pc: null as number | null };
		let board: BoardScene | null = null;

		const fit = () => {
			const ratio = Math.min(2, window.devicePixelRatio || 1);
			const width = box.clientWidth;
			const height = box.clientHeight;

			if (
				width !== scope.width ||
				height !== scope.height ||
				ratio !== scope.ratio
			) {
				scope.width = width;
				scope.height = height;
				scope.ratio = ratio;
				canvas.width = Math.round(width * ratio);
				canvas.height = Math.round(height * ratio);
			}

			const surface = boardCanvas.current;

			if (board && surface) {
				board.resize(surface.clientWidth, surface.clientHeight, ratio);
				stage.current.width = surface.clientWidth;
				stage.current.height = surface.clientHeight;
				for (const [id, tag] of labels.current)
					stage.current.tags.set(id, tag.offsetWidth);
			}
		};

		const watch = new ResizeObserver(fit);

		watch.observe(box);
		if (boardCanvas.current) watch.observe(boardCanvas.current);
		fit();

		const cancelStart = whenIdle(() => {
			if (!boardCanvas.current) return;

			try {
				board = new BoardScene(boardCanvas.current, palette);
				fit();
			} catch {
				board = null;
			}
		});

		let visible = true;
		const seen = new IntersectionObserver(([entry]) => {
			visible = entry?.isIntersecting ?? true;
		});

		seen.observe(node);

		let raf = 0;
		let last = performance.now();

		const loop = (now: number) => {
			const wall = (now - last) / 1000;

			last = now;
			if (visible) tick(wall, scope, board, glow, publish);
			raf = requestAnimationFrame(loop);
		};

		raf = requestAnimationFrame(loop);

		return () => {
			cancelStart();
			cancelAnimationFrame(raf);
			watch.disconnect();
			seen.disconnect();
			board?.dispose();
		};
	}, []);

	const changeStep = (next: number) => {
		if (next === step) return;
		capture?.zoom(TIMEBASES[step], TIMEBASES[next], trigger);
		setStep(next);
	};

	const restart = () => {
		setGeneration((g) => g + 1);
		setRunning(true);
	};

	const onBoardDown = (event: PointerEvent<HTMLDivElement>) => {
		if (event.pointerType === "mouse" && event.button !== 0) return;
		yaw.current.grab = { x: event.clientX, value: yaw.current.value };
	};

	const onBoardMove = (event: PointerEvent<HTMLDivElement>) => {
		const grab = yaw.current.grab;

		if (!grab) return;

		const next = grab.value + (event.clientX - grab.x) * 0.006;

		yaw.current.value = Math.max(-0.9, Math.min(0.9, next));
	};

	const onBoardUp = () => {
		yaw.current.grab = null;
	};

	return (
		<div className="pi" ref={root} data-tab={tab}>
			<div className="pi-main">
				<div
					className="pi-board"
					ref={boardBox}
					onPointerDown={onBoardDown}
					onPointerMove={onBoardMove}
					onPointerUp={onBoardUp}
					onPointerCancel={onBoardUp}
					onPointerLeave={onBoardUp}
				>
					<canvas
						className="pi-board__canvas"
						ref={boardCanvas}
						aria-label="Raspberry Pi 5 board, lit by the emulator's trace"
						role="img"
					/>
					<div className="pi-board__labels" aria-hidden="true">
						{(Object.keys(LABELS) as Anchor["id"][]).map((id) => (
							<span
								key={id}
								className="pi-tag"
								data-id={id}
								ref={(node) => {
									if (node) labels.current.set(id, node);
									else labels.current.delete(id);
								}}
							>
								{LABELS[id]}
							</span>
						))}
					</div>
					<Printed store={store} />
					{error ? (
						<p className="pi-board__error">
							The emulator could not load: {error}
						</p>
					) : null}
				</div>

				<div className="pi-scope" ref={scopeBox}>
					<canvas
						className="pi-scope__canvas"
						ref={scopeCanvas}
						role="img"
						aria-label="Logic analyzer: core states, instructions, bus transactions, GPIO17, TXD and the ACT LED over the last ten divisions"
					/>
				</div>

				<div className="pi-deck">
					<Knob step={step} onStep={changeStep} />
					<Readout store={store} perDivision={perDivision} />
					<div className="pi-deck__right">
						<fieldset className="pi-chips">
							<legend className="pi-label">Skip quiet time to the next</legend>
							{TRIGGERS.map((t) => (
								<button
									key={t.id}
									type="button"
									className="pi-chip"
									aria-pressed={trigger === t.id}
									title={t.hint}
									onClick={() => setTrigger(t.id)}
								>
									{t.label}
								</button>
							))}
						</fieldset>
						<div className="pi-buttons">
							<button
								type="button"
								className="pi-button"
								aria-pressed={running}
								onClick={() => setRunning((r) => !r)}
							>
								{running ? "Stop" : "Run"}
							</button>
							<button type="button" className="pi-button" onClick={restart}>
								Reset
							</button>
						</div>
					</div>
				</div>
			</div>

			<div className="pi-side">
				<div className="pi-tabs" role="tablist" aria-label="Record">
					{TABS.map((t) => (
						<button
							key={t.id}
							type="button"
							role="tab"
							className="pi-tab"
							aria-selected={tab === t.id}
							onClick={() => setTab(t.id)}
						>
							{t.label}
						</button>
					))}
				</div>
				<div className="pi-side__panel" data-panel="source">
					<SourceView store={store} />
				</div>
				<div className="pi-side__panel" data-panel="registers">
					<Registers store={store} />
				</div>
				<div className="pi-side__panel" data-panel="bus">
					<BusLog store={store} />
				</div>
			</div>
		</div>
	);
}
