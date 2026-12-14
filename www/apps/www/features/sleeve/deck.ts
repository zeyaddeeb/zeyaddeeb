import { blank, engrave, type Light, type Stretch, stretchOf } from "./first";
import {
	bandAt,
	clampFold,
	columnsFor,
	middleOf,
	paint,
	pulled,
	shades,
	slide,
	TURN,
	type Verdict,
	verdict,
} from "./fold";
import type { Groove } from "./groove";
import { bands, LENGTH, RATE } from "./groove-data";
import { Needle } from "./needle";
import { solveAt } from "./solver";

export const SPEEDS = [0.5, 1, 2] as const;

export type Speed = (typeof SPEEDS)[number];

export type First = "circle" | "sky";

export const GALAXY = 2;
export const DIGITS = 3;

export interface Snapshot {
	band: number;
	verdict: Verdict;
	found: number[];
	playing: boolean;
	speed: Speed;
	sound: boolean;
	mirrored: boolean;
	inverted: boolean;
	sleeved: boolean;
	ready: boolean;
	bare: boolean;
	swappable: boolean;
	first: First;
	looking: boolean;
	misled: boolean;
}

interface Glide {
	from: number;
	to: number;
	start: number;
	lasts: number;
	step: (value: number) => void;
}

const ROWS = 400;
const INK: [number, number, number] = [18, 18, 17];
const PAPER: [number, number, number] = [249, 248, 242];
const PLATTER = 0.12;
const CAMERA = 600;
const FIRST_FOLD = 0.9975;

const ease = (t: number) => 1 - (1 - t) ** 3;

export const initial: Snapshot = {
	band: 1,
	verdict: verdict(bands[1].fold * FIRST_FOLD, bands[1]),
	found: [],
	playing: false,
	speed: 1,
	sound: true,
	mirrored: true,
	inverted: false,
	sleeved: false,
	ready: false,
	bare: false,
	swappable: false,
	first: "circle",
	looking: false,
	misled: false,
};

export const showsSky = ({ band, first, verdict }: Snapshot) =>
	verdict === "upright" && (band === GALAXY || (band === 1 && first === "sky"));

export class Deck {
	snapshot = initial;
	fold = bands[1].fold * FIRST_FOLD;
	at = bands[1].start;
	private anchor = bands[1].anchor;
	private levels = { low: bands[1].low, high: bands[1].high };
	private blend = 0;
	private rate = 0;
	private held = false;
	private sounding = false;
	private groove: Groove | null = null;
	private firsts: Record<First, Stretch> | null = null;
	private swap = 0;
	private canvas: HTMLCanvasElement | null = null;
	private pixels: ImageData | null = null;
	private words: Uint32Array | null = null;
	private shape = { width: 0, height: 0 };
	private glides = new Map<string, Glide>();
	private listeners = new Set<() => void>();
	private watchers = new Set<() => void>();
	private needle = new Needle();
	private table = shades(INK, PAPER);
	private stale = true;
	private moved = true;
	private frame = 0;
	private clock = 0;
	private still = false;

	subscribe = (listener: () => void) => {
		this.listeners.add(listener);

		return () => this.listeners.delete(listener);
	};

	read = () => this.snapshot;

	watch(watcher: () => void) {
		this.watchers.add(watcher);
		watcher();

		return () => {
			this.watchers.delete(watcher);
		};
	}

	open() {
		const media = window.matchMedia("(prefers-reduced-motion: reduce)");
		const prefer = () => {
			this.still = media.matches;
		};

		prefer();
		media.addEventListener("change", prefer);
		this.clock = performance.now();
		this.frame = requestAnimationFrame(this.run);

		return () => {
			media.removeEventListener("change", prefer);
			cancelAnimationFrame(this.frame);
			this.needle.close();
			this.needle = new Needle();
		};
	}

	load(groove: Groove | null, light: Light | null) {
		const whole = groove ?? blank();

		this.groove = whole;

		if (light)
			this.firsts = { circle: stretchOf(whole), sky: engrave(whole, light) };

		this.redraw();
		this.set({ ready: true, bare: !groove, swappable: light !== null });
	}

	get samples() {
		return this.groove?.raw ?? null;
	}

	get columns() {
		return this.pixels?.width ?? 0;
	}

	get rows() {
		return ROWS;
	}

	get playhead() {
		const columns = this.columns;

		if (!columns) return 0;

		const column = middleOf(columns) + (this.at - this.anchor) / this.fold;

		return column / columns;
	}

	get turn() {
		return (this.at / TURN) * 360;
	}

	mount(canvas: HTMLCanvasElement) {
		this.canvas = canvas;

		const observer = new ResizeObserver(([entry]) => {
			const { width, height } = entry.contentRect;

			if (width < 2 || height < 2) return;
			if (width === this.shape.width && height === this.shape.height) return;

			this.shape = { width, height };

			const columns = columnsFor(width, height);

			if (columns !== this.columns) {
				canvas.width = columns;
				canvas.height = ROWS;
				this.pixels = new ImageData(columns, ROWS);
				this.words = new Uint32Array(this.pixels.data.buffer);
			}

			this.redraw();
			this.draw();
		});

		observer.observe(canvas);

		return () => {
			observer.disconnect();
			this.canvas = null;
			this.shape = { width: 0, height: 0 };
		};
	}

	tune(fold: number) {
		this.glides.delete("fold");
		this.setFold(fold);
	}

	nudge(samples: number) {
		this.tune(this.fold + samples);
	}

	pull(column: number, rowsMoved: number) {
		this.tune(pulled(this.fold, column, this.columns, rowsMoved));
	}

	askSolver() {
		if (!this.groove) return;

		const found = solveAt(this.groove.raw, bands[this.snapshot.band].anchor);

		if (found) this.glideFold(found);
	}

	drop(band: number) {
		this.at = bands[band].start;
		this.rate = this.snapshot.playing ? this.snapshot.speed : 0;
		this.face(band);
		this.touch();
	}

	hold() {
		this.held = true;
		this.rate = 0;
		this.wake();
	}

	spin(turns: number, seconds: number) {
		this.at = Math.min(LENGTH - 1, Math.max(0, this.at + turns * TURN));
		this.rate = seconds > 0 ? (turns * TURN) / RATE / seconds : 0;
		this.follow();
		this.touch();
	}

	release() {
		this.held = false;
	}

	play(playing = !this.snapshot.playing) {
		if (playing && this.at >= LENGTH - RATE / 2) this.drop(0);

		this.wake();
		this.set({ playing });
	}

	setSpeed(speed: Speed) {
		this.set({ speed });
	}

	setSound(sound: boolean) {
		this.wake();
		this.set({ sound });
	}

	setMirrored(mirrored: boolean) {
		this.set({ mirrored });
	}

	setInverted(inverted: boolean) {
		this.set({ inverted });
		this.glide("blend", this.blend, inverted ? 1 : 0, 240, (value) => {
			this.blend = value;
			this.redraw();
		});
	}

	setFirst(first: First) {
		const { groove, firsts } = this;

		if (!groove || !firsts) return;

		const { from, raw } = firsts[first];

		groove.raw.set(raw, from);
		this.needle.patch(raw, from);
		this.set({ first });
		this.glide("first", this.swap, first === "sky" ? 1 : 0, 320, (part) => {
			const { circle, sky } = firsts;

			this.swap = part;

			for (let i = 0; i < circle.clean.length; i++)
				groove.clean[from + i] =
					circle.clean[i] + (sky.clean[i] - circle.clean[i]) * part;

			this.redraw();
		});
	}

	setLooking(looking: boolean) {
		this.set({ looking });
	}

	setSleeved(sleeved: boolean) {
		this.set({ sleeved });

		if (!sleeved) return;

		const band = bands[this.snapshot.band];

		this.setMirrored(false);
		this.setInverted(true);
		this.setSpeed(1);

		if (band.kind === "picture") this.glideFold(band.fold);
	}

	private glideFold(fold: number) {
		this.glide("fold", this.fold, clampFold(fold), CAMERA, (value) =>
			this.setFold(value),
		);
	}

	private setFold(fold: number) {
		const next = clampFold(fold);

		if (next === this.fold) return;

		this.fold = next;
		this.redraw();
		this.judge();
	}

	private judge() {
		const { band, found } = this.snapshot;
		const next = verdict(this.fold, bands[band]);
		const stood = next === "upright" && !found.includes(band);

		if (next !== this.snapshot.verdict || stood)
			this.set({
				verdict: next,
				found: stood ? [...found, band] : found,
			});
	}

	private face(band: number) {
		if (band === this.snapshot.band) return;

		const { anchor, low, high } = bands[band];
		const from = this.anchor;
		const before = this.levels;
		const fold = this.fold;

		this.set({ band });
		this.judge();
		this.glide("anchor", 0, 1, CAMERA, (part) => {
			this.anchor = part === 1 ? anchor : slide(from, anchor, fold, part);
			this.levels = {
				low: before.low + (low - before.low) * part,
				high: before.high + (high - before.high) * part,
			};
			this.redraw();
		});
	}

	private follow() {
		const band = bandAt(bands, this.at);

		if (band !== this.snapshot.band) this.face(band);
	}

	private glide(
		name: string,
		from: number,
		to: number,
		lasts: number,
		step: Glide["step"],
	) {
		if (this.still || from === to) {
			this.glides.delete(name);
			step(to);

			return;
		}

		this.glides.set(name, {
			from,
			to,
			lasts,
			step,
			start: performance.now(),
		});
	}

	private wake() {
		if (this.groove && this.snapshot.sound) this.needle.start(this.groove.raw);
	}

	private set(change: Partial<Snapshot>) {
		const next = { ...this.snapshot, ...change };
		const { band, mirrored, inverted, looking } = next;
		const agreed = band === GALAXY && looking && inverted && showsSky(next);

		next.misled = mirrored && (next.misled || agreed);
		this.snapshot = next;

		for (const listener of this.listeners) listener();
	}

	private redraw() {
		this.stale = true;
		this.moved = true;
	}

	private touch() {
		this.moved = true;
	}

	private run = (now: number) => {
		const seconds = Math.min(0.05, Math.max(0, (now - this.clock) / 1000));

		this.clock = now;
		this.frame = requestAnimationFrame(this.run);

		for (const [name, glide] of this.glides) {
			const part = Math.min(1, Math.max(0, (now - glide.start) / glide.lasts));

			if (part === 1) this.glides.delete(name);

			glide.step(
				part === 1
					? glide.to
					: glide.from + (glide.to - glide.from) * ease(part),
			);
		}

		this.advance(seconds);

		if (this.stale) this.draw();

		if (this.moved) {
			this.moved = false;

			for (const watcher of this.watchers) watcher();
		}
	};

	private advance(seconds: number) {
		const { playing, speed, sound } = this.snapshot;

		if (!this.held) {
			const wanted = playing ? speed : 0;

			this.rate += (wanted - this.rate) * (1 - Math.exp(-seconds / PLATTER));

			if (Math.abs(this.rate - wanted) < 0.002) this.rate = wanted;

			if (this.rate !== 0) {
				const at = this.at + this.rate * RATE * seconds;

				this.at = Math.min(LENGTH - 1, Math.max(0, at));
				this.follow();
				this.touch();

				if (at >= LENGTH - 1 && playing) this.set({ playing: false });
			}
		} else {
			this.rate *= Math.exp(-seconds / PLATTER);
		}

		const heard = sound && this.rate !== 0;

		if (heard || this.sounding) this.needle.move(this.at, this.rate, heard);

		this.sounding = heard;
	}

	private draw() {
		const context = this.canvas?.getContext("2d");

		if (!context || !this.pixels || !this.words || !this.groove) return;

		this.stale = false;
		paint(
			this.groove.clean,
			{
				fold: this.fold,
				anchor: this.anchor,
				columns: this.columns,
				rows: ROWS,
			},
			this.levels,
			this.blend,
			this.table,
			this.words,
		);
		context.putImageData(this.pixels, 0, 0);
	}
}
