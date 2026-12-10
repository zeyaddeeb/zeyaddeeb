import type { Pi5 } from "@zeyaddeeb/wasm";
import { DIVISIONS } from "./timebase";

export interface Model {
	cores: number;
	clocks: {
		ticks_per_second: number;
		cpu_hz: number;
		counter_hz: number;
		rp1_uart_hz: number;
		debug_uart_hz: number;
	};
	latency_ns: {
		dram: number;
		peripheral: number;
		pcie_link: number;
		pcie_issue: number;
		rio_pacing: number;
	};
	cycles: Record<string, number>;
	strides: {
		instructions: number;
		writes: number;
		bus: number;
		pins: number;
		frames: number;
		cores: number;
	};
}

export const KIND = {
	fetch: 0,
	read: 1,
	write: 2,
	posted: 3,
	fault: 4,
} as const;

export const UNIT = {
	dram: 0,
	systemTimer: 1,
	debugUart: 2,
	aonGpio: 3,
	rp1Io: 4,
	rp1Rio: 5,
	rp1Pads: 6,
	rp1Uart: 7,
	rp1Other: 8,
	unmapped: 9,
} as const;

export const PIN = { led: 17, txd: 14, act: 60 } as const;

export const LEVEL = { low: 0, high: 1, floating: 2, uart: 3 } as const;

export const RUN = {
	running: 0,
	waitEvent: 1,
	waitInterrupt: 2,
	off: 3,
} as const;

export const REGISTERS = 34;
export const SP = 31;
export const NZCV = 32;
export const EL = 33;

export const isRp1 = (unit: number) =>
	unit >= UNIT.rp1Io && unit <= UNIT.rp1Other;

export class Records {
	data: Float64Array;
	size = 0;

	constructor(
		readonly stride: number,
		capacity = 256,
	) {
		this.data = new Float64Array(capacity * stride);
	}

	get count() {
		return this.size / this.stride;
	}

	time(i: number) {
		return this.data[i * this.stride];
	}

	get(i: number, field: number) {
		return this.data[i * this.stride + field];
	}

	last(field = 0) {
		return this.count > 0 ? this.get(this.count - 1, field) : Number.NaN;
	}

	private room(extra: number) {
		if (this.size + extra <= this.data.length) return;

		let length = this.data.length * 2;

		while (length < this.size + extra) length *= 2;

		const next = new Float64Array(length);

		next.set(this.data.subarray(0, this.size));
		this.data = next;
	}

	push(values: ArrayLike<number>) {
		this.room(values.length);

		const at = this.count;
		const t = values[0];

		if (at > 0 && t < this.time(at - 1)) {
			let i = at;

			while (i > 0 && this.time(i - 1) > t) i--;

			this.data.copyWithin((i + 1) * this.stride, i * this.stride, this.size);

			for (let k = 0; k < this.stride; k++)
				this.data[i * this.stride + k] = values[k];

			this.size += this.stride;
			return;
		}

		for (let k = 0; k < this.stride; k++) this.data[this.size + k] = values[k];

		this.size += this.stride;
	}

	lower(t: number) {
		let lo = 0;
		let hi = this.count;

		while (lo < hi) {
			const mid = (lo + hi) >> 1;

			if (this.time(mid) < t) lo = mid + 1;
			else hi = mid;
		}

		return lo;
	}

	drop(count: number) {
		if (count <= 0) return;

		const cut = Math.min(count, this.count) * this.stride;

		this.data.copyWithin(0, cut, this.size);
		this.size -= cut;
	}

	clear() {
		this.size = 0;
	}
}

export class RegisterFile {
	readonly base = new Float64Array(REGISTERS * 2);
	readonly state = new Float64Array(REGISTERS * 2);
	readonly written = new Float64Array(REGISTERS).fill(Number.NEGATIVE_INFINITY);
	private cursor = 0;
	private time = Number.NEGATIVE_INFINITY;

	constructor(private readonly writes: Records) {}

	private reset() {
		this.state.set(this.base);
		this.written.fill(Number.NEGATIVE_INFINITY);
		this.cursor = 0;
		this.time = Number.NEGATIVE_INFINITY;
	}

	at(t: number) {
		if (t < this.time) this.reset();

		const w = this.writes;

		while (this.cursor < w.count && w.time(this.cursor) <= t) {
			const register = w.get(this.cursor, 1);

			this.state[register * 2] = w.get(this.cursor, 2);
			this.state[register * 2 + 1] = w.get(this.cursor, 3);
			this.written[register] = w.time(this.cursor);
			this.cursor++;
		}

		this.time = t;
		return this.state;
	}

	absorb(count: number) {
		const w = this.writes;

		for (let i = 0; i < count && i < w.count; i++) {
			const register = w.get(i, 1);

			this.base[register * 2] = w.get(i, 2);
			this.base[register * 2 + 1] = w.get(i, 3);
		}

		this.reset();
	}
}

export type Trigger = "led" | "uart" | "wake" | "free";

export interface Jump {
	from: number;
	to: number;
}

const BUDGET = 400_000;
const SEARCH_SECONDS = 4;
const HISTORY_SECONDS = 12;

export class Capture {
	readonly tps: number;
	readonly instructions: Records[];
	readonly writes: Records[];
	readonly bus: Records[];
	readonly states: Records[];
	readonly registers: RegisterFile[];
	readonly pins = new Map<number, Records>();
	readonly frames = new Map<number, Records>();
	readonly jumps: Jump[] = [];
	playhead = 0;
	behind = false;

	constructor(
		private readonly pi: Pi5,
		readonly model: Model,
	) {
		this.tps = model.clocks.ticks_per_second;

		const cores = Array.from({ length: model.cores });

		this.instructions = cores.map(() => new Records(4, 4096));
		this.writes = cores.map(() => new Records(4, 4096));
		this.bus = cores.map(() => new Records(10, 1024));
		this.states = cores.map(() => new Records(2, 64));
		this.registers = this.writes.map((w) => new RegisterFile(w));
		this.drain();
	}

	get horizon() {
		return this.pi.now();
	}

	pin(id: number) {
		let found = this.pins.get(id);

		if (!found) {
			found = new Records(2, 64);
			this.pins.set(id, found);
		}

		return found;
	}

	uart(unit: number) {
		let found = this.frames.get(unit);

		if (!found) {
			found = new Records(4, 256);
			this.frames.set(unit, found);
		}

		return found;
	}

	private drain() {
		const s = this.model.strides;
		const instr = this.pi.take_instructions();

		for (let i = 0; i < instr.length; i += s.instructions)
			this.instructions[instr[i + 4]].push([
				instr[i],
				instr[i + 1],
				instr[i + 2],
				instr[i + 3],
			]);

		const writes = this.pi.take_writes();

		for (let i = 0; i < writes.length; i += s.writes)
			this.writes[writes[i + 1]].push([
				writes[i],
				writes[i + 2],
				writes[i + 3],
				writes[i + 4],
			]);

		const bus = this.pi.take_bus();

		for (let i = 0; i < bus.length; i += s.bus)
			this.bus[bus[i + 6]].push([
				bus[i],
				bus[i + 1],
				bus[i + 2],
				bus[i + 3],
				bus[i + 4],
				bus[i + 5],
				bus[i + 7],
				bus[i + 8],
				bus[i + 9],
				bus[i + 10],
			]);

		const pins = this.pi.take_pins();

		for (let i = 0; i < pins.length; i += s.pins)
			this.pin(pins[i + 1]).push([pins[i], pins[i + 2]]);

		const frames = this.pi.take_frames();

		for (let i = 0; i < frames.length; i += s.frames)
			this.uart(frames[i + 2]).push([
				frames[i],
				frames[i + 1],
				frames[i + 3],
				frames[i + 4],
			]);

		const states = this.pi.take_cores();

		for (let i = 0; i < states.length; i += s.cores)
			this.states[states[i + 1]].push([states[i], states[i + 2]]);
	}

	ensure(until: number, budget = BUDGET) {
		if (this.horizon >= until) return true;

		const done = this.pi.run(until, budget);

		this.drain();
		return done;
	}

	private triggers(kind: Trigger): Records | null {
		if (kind === "led") return this.pin(PIN.led);
		if (kind === "uart") return this.uart(UNIT.rp1Uart);
		if (kind === "wake") return this.states[0];
		return null;
	}

	private isTrigger(kind: Trigger, records: Records, i: number) {
		if (kind === "wake") return records.get(i, 1) === RUN.running && i > 0;
		if (kind === "led") return i > 0;
		return true;
	}

	lastTrigger(kind: Trigger, atOrBefore: number) {
		if (atOrBefore <= 0) return 0;

		const records = this.triggers(kind);

		if (!records) return null;

		for (let i = records.lower(atOrBefore + 1) - 1; i >= 0; i--)
			if (this.isTrigger(kind, records, i)) return records.time(i);

		return 0;
	}

	nextTrigger(kind: Trigger, after: number, limit: number) {
		const records = this.triggers(kind);

		if (!records) return null;

		let budget = BUDGET;

		for (;;) {
			for (let i = records.lower(after + 1); i < records.count; i++)
				if (this.isTrigger(kind, records, i) && records.time(i) > after)
					return records.time(i);

			if (this.horizon >= limit || budget <= 0) return null;

			const before = this.horizon;
			const step = Math.min(limit, before + (limit - after) / 8 + 1);

			this.ensure(step, budget);
			budget -= BUDGET / 4;

			if (this.horizon === before) return null;
		}
	}

	advance(wallSeconds: number, perDivision: number, trigger: Trigger) {
		const division = perDivision * this.tps;
		const screen = division * DIVISIONS;
		let target = this.playhead + wallSeconds * division;

		this.ensure(target + division);

		if (trigger !== "free") {
			const last = this.lastTrigger(trigger, target) ?? 0;
			const next = this.nextTrigger(
				trigger,
				target,
				target + Math.max(screen * 2, SEARCH_SECONDS * this.tps),
			);

			if (
				next !== null &&
				next - target > screen * 0.5 &&
				target - last >= screen * 0.9
			) {
				const to = next - division * 0.5;

				if (to > target) {
					this.jumps.push({ from: target, to });
					target = to;
					this.ensure(target + division);
				}
			}
		}

		this.behind = target > this.horizon;
		this.playhead = Math.min(target, this.horizon);
		this.trim();
	}

	zoom(from: number, to: number, trigger: Trigger) {
		if (to >= from || trigger === "free") return;

		const oldScreen = from * DIVISIONS * this.tps;
		const newScreen = to * DIVISIONS * this.tps;
		const last = this.lastTrigger(trigger, this.playhead);

		if (last === null) return;

		const age = this.playhead - last;

		if (age > newScreen * 0.6 && age < oldScreen) {
			this.playhead = last + newScreen * 0.4;
		}
	}

	private trim() {
		const cut = this.playhead - HISTORY_SECONDS * this.tps;

		if (cut <= 0) return;

		for (const r of this.instructions) r.drop(r.lower(cut));
		for (const r of this.bus) r.drop(r.lower(cut));
		for (const r of this.frames.values()) r.drop(r.lower(cut));

		this.writes.forEach((w, core) => {
			const count = w.lower(cut);

			if (count > 0) {
				this.registers[core].absorb(count);
				w.drop(count);
			}
		});

		for (const r of [...this.pins.values(), ...this.states])
			r.drop(r.lower(cut) - 1);

		while (this.jumps.length > 0 && this.jumps[0].to < cut) this.jumps.shift();
	}

	current(core: number, t: number) {
		const r = this.instructions[core];
		const i = r.lower(t + 1) - 1;

		return i >= 0 ? i : null;
	}

	state(core: number, t: number) {
		const r = this.states[core];
		const i = r.lower(t + 1) - 1;

		return i >= 0 ? r.get(i, 1) : RUN.off;
	}

	level(id: number, t: number) {
		const r = this.pin(id);
		const i = r.lower(t + 1) - 1;

		return i >= 0 ? r.get(i, 1) : LEVEL.floating;
	}
}
