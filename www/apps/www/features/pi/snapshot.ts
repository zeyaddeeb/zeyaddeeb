import { type Capture, isRp1, KIND, REGISTERS, RUN, UNIT } from "./capture";
import type { Frame } from "./guest";
import { character, describe, meaning, type Place } from "./names";
import { codeAt } from "./program";

export interface BusEntry {
	key: string;
	time: number;
	kind: number;
	place: Place;
	value: number;
	meaning: string;
	latency: number;
	arrived: boolean;
	remote: boolean;
}

export interface Snapshot {
	ready: boolean;
	time: number;
	pc: number | null;
	frames: Frame[];
	state: number;
	stall: number | null;
	registers: number[];
	fresh: boolean[];
	bus: BusEntry[];
	printed: string;
	behind: boolean;
}

export const EMPTY: Snapshot = {
	ready: false,
	time: 0,
	pc: null,
	frames: [],
	state: RUN.off,
	stall: null,
	registers: Array(REGISTERS * 2).fill(0),
	fresh: Array(REGISTERS).fill(false),
	bus: [],
	printed: "",
	behind: false,
};

const BUS_ROWS = 6;
const PRINTED = 48;

export function snapshot(
	capture: Capture,
	freshTicks: number,
	previous: Snapshot,
): Snapshot {
	const t = capture.playhead;
	const tps = capture.tps;
	const index = capture.current(0, t);
	const instructions = capture.instructions[0];
	const pc = index === null ? null : instructions.get(index, 2);
	const state = capture.state(0, t);
	let stall: number | null = null;

	if (index !== null) {
		const start = instructions.time(index);
		const end = start + instructions.get(index, 1);

		if (end > t && end - start > tps * 50e-9) stall = (end - t) / tps;
	}

	const file = capture.registers[0];
	const values = file.at(t);
	const fresh = Array.from(file.written, (w) => t - w <= freshTicks);
	const bus: BusEntry[] = [];
	const records = capture.bus[0];

	for (let i = records.lower(t + 1) - 1; i >= 0 && bus.length < BUS_ROWS; i--) {
		const kind = records.get(i, 6);

		if (kind === KIND.fetch) continue;

		const unit = records.get(i, 8);
		const addr = records.get(i, 3);
		const value = records.get(i, 4);
		const place = describe(addr, unit);
		const start = records.time(i);
		const service = records.get(i, 1);
		const end = records.get(i, 2);
		const done = kind === KIND.posted ? service : end;

		bus.push({
			key: `${start}:${addr}`,
			time: (start - t) / tps,
			kind,
			place,
			value,
			meaning: meaning(place, value, kind),
			latency: (done - start) / tps,
			arrived: done <= t,
			remote: isRp1(unit),
		});
	}

	const uart = capture.uart(UNIT.rp1Uart);
	let printed = "";

	for (let i = uart.lower(t + 1) - 1; i >= 0 && printed.length < PRINTED; i--) {
		const end = uart.time(i) + uart.get(i, 1) * (uart.get(i, 3) || 10);

		if (end > t) continue;

		const byte = uart.get(i, 2);
		const text = byte === 0x0a ? "\n" : byte === 0x0d ? "" : character(byte);

		printed = text + printed;
	}

	const code = pc === null ? null : codeAt(pc);
	const frames = code && code.frames.length > 0 ? code.frames : previous.frames;

	return {
		ready: true,
		time: t / tps,
		pc,
		frames,
		state,
		stall,
		registers: Array.from(values),
		fresh,
		bus,
		printed,
		behind: capture.behind,
	};
}

export function createStore() {
	let current = EMPTY;
	const listeners = new Set<() => void>();

	return {
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		get: () => current,
		set(next: Snapshot) {
			current = next;
			for (const listener of listeners) listener();
		},
	};
}

export type Store = ReturnType<typeof createStore>;
