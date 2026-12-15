declare module "@zeyaddeeb/wasm" {
	export default function init(): Promise<unknown>;

	export function lerp_array(
		current: Float32Array,
		target: Float32Array,
		factor: number,
	): Float32Array;
	export function smooth_frequency_data(
		current: Float32Array,
		previous: Float32Array,
		smoothing: number,
	): Float32Array;

	export class AudioProcessor {
		constructor(fftSize: number);
		free(): void;
		process(samples: Float32Array): Float32Array;
		get_frequency_bins(samples: Float32Array, numBins: number): Float32Array;
		normalize_for_visualization(
			data: Float32Array,
			minDb: number,
			maxDb: number,
		): Float32Array;
	}

	export class HyperbolicTiling {
		private constructor();
		// biome-ignore lint/suspicious/noMisleadingInstantiator: mirrors the wasm-bindgen generated constructor
		static new(
			p: number,
			q: number,
			maxTiles: number,
			minSize: number,
		): HyperbolicTiling;
		free(): void;
		tile_count(): number;
		polygon_sides(): number;
		points_per_tile(): number;
		boundary_points_per_tile(): number;
		points_per_blade(): number;
		get_meta(): Uint32Array;
		get_base_vertices(): Float64Array;
		transform_vertices(
			aRe: number,
			aIm: number,
			bRe: number,
			bIm: number,
		): Float64Array;
	}

	export class LifeUniverse {
		private constructor();
		// biome-ignore lint/suspicious/noMisleadingInstantiator: mirrors the wasm-bindgen generated constructor
		static new(width: number, height: number): LifeUniverse;
		free(): void;
		width(): number;
		height(): number;
		cells_ptr(): number;
		ages_ptr(): number;
		get_cells(): Uint8Array;
		get_ages(): Uint8Array;
		tick(): void;
		toggle_cell(row: number, col: number): void;
		set_cell(row: number, col: number, state: number): void;
		clear(): void;
		seed_random(probability: number, seed: number): void;
	}

	export enum Pulse {
		Coast = 0,
		Plus = 1,
		Minus = 2,
	}

	export class Aacs {
		constructor(deadband: number);
		free(): void;
		step(dt: number): Pulse;
		nudge(rate: number): void;
		signal_db(): number;
		set_deadband(deadband: number): void;
		error(): number;
		rate(): number;
		pulses(): number;
	}

	export class Fds {
		constructor();
		free(): void;
		fail(): void;
		relocate(routine: number, base: number): number;
		healthy(): boolean;
		frame(watts: number, nanotesla: number): Uint16Array;
		peek(word: number): number;
		owners(): Uint8Array;
		base(routine: number): number;
	}

	export function beamwidth(): number;
	export function kick(): number;
	export function routine_count(): number;
	export function routine_name(routine: number): string;
	export function routine_len(routine: number): number;
	export function calls(): Uint32Array;
	export function command_bits(opcode: number, operand: number): Uint8Array;

	export class Wheel {
		constructor(sigma: number, rho: number);
		free(): void;
		place(x: number, y: number, z: number): void;
		shove(dx: number): void;
		set_rho(rho: number): void;
		rounded(places: number): Wheel;
		advance(tau: number, samples: number): Float32Array;
		x(): number;
		y(): number;
		z(): number;
		angle(): number;
	}

	export function hopf(sigma: number): number;
	export class Swarm {
		constructor(sigma: number, rho: number);
		free(): void;
		scatter(x: number, y: number, z: number, spread: number, n: number): void;
		clear(): void;
		len(): number;
		is_empty(): boolean;
		set_rho(rho: number): void;
		advance(tau: number): Float32Array;
	}

	export class Sky {
		constructor(bytes: Uint8Array);
		free(): void;
		temperature(x: number, y: number, z: number): number;
		leftover(x: number, y: number, z: number): number;
		dust(x: number, y: number, z: number): number;
		seen(x: number, y: number, z: number): number;
		lean(x: number, y: number, z: number): number;
		monopole(): number;
		dipole(): number;
		direction(): Float32Array;
		unit_leftover(): number;
		fringes(
			sky_t: number,
			heater_t: number,
			dust: number,
			samples: number,
		): Float32Array;
	}

	export function heater_gap(
		sky_t: number,
		heater_t: number,
		leftover: number,
	): number;
	export function beat_hz(gap: number): number;
	export function speed_kms(
		t_a: number,
		lean_a: number,
		t_b: number,
		lean_b: number,
	): number;
	export function celsius(kelvin: number): number;

	export class CupReader {
		constructor(bytes: Uint8Array);
		free(): void;
		depth(): number;
		len(): number;
		is_empty(): boolean;
		capacity(): number;
		meta(key: string): string | undefined;
		truncate(len: number): void;
		push(token: number): Float32Array;
	}

	export class KinModel {
		constructor(bytes: Uint8Array);
		free(): void;
		outputs(pixels: Float32Array): Float32Array;
		filters(count: number): Float32Array;
	}

	export class KinDigits {
		constructor(pixels: Uint8Array, labels: Uint8Array);
		free(): void;
		accuracy(model: KinModel): number;
		rate(model: KinModel, from: number, to: number): number;
		agreement(a: KinModel, b: KinModel): number;
	}

	export class KinLesson {
		constructor(
			student: KinModel,
			teacher: KinModel,
			seed: number,
			batch: number,
		);
		free(): void;
		run(steps: number): number;
		steps(): number;
		last_static(): Float32Array;
		student(): KinModel;
		toward(digits: KinDigits, parent: KinModel, target: KinModel): number;
		accuracy(digits: KinDigits): number;
		rate(digits: KinDigits, from: number, to: number): number;
		outputs(pixels: Float32Array): Float32Array;
	}

	export class KinProbe {
		constructor(digits: KinDigits, parent: KinModel, suspect: KinModel);
		free(): void;
		reference(model: KinModel): void;
		paired(lesson: KinLesson): number;
	}

	export class Crowd {
		constructor(budget: number);
		free(): void;
		budget(): number;
		rule_count(): number;
		len(): number;
		is_empty(): boolean;
		push(value: number): boolean;
		pop(): void;
		clear(): void;
		bet(): Float64Array;
		answered(): number;
		silent(): number;
		unexplored(): number;
		guess_count(): number;
		silent_count(): number;
		considered(): number;
		paint(
			slot: number,
			width: number,
			height: number,
			t: number,
			palette: Uint32Array,
		): Uint8Array;
		tiles(slot: number, minSide: number): string;
		leaders(slot: number, count: number): string;
		pick(slot: number, x: number, y: number): string;
		locate(slot: number, id: number): Float64Array;
	}

	export function pi_model(): string;
	export function pi_disassemble(word: number, pc: number): string;

	export class Pi5 {
		constructor(image: Uint8Array);
		free(): void;
		run(until: number, budget: number): boolean;
		now(): number;
		retired(): number;
		take_instructions(): Float64Array;
		take_writes(): Float64Array;
		take_bus(): Float64Array;
		take_pins(): Float64Array;
		take_frames(): Float64Array;
		take_cores(): Float64Array;
	}

	export function monkeys_read(input: string): string;
	export function monkeys_judge(input: string): string;
	export function monkeys_figure(input: string, k: string): string;

	export class MonkeysRun {
		constructor(input: string);
		free(): void;
		step(n: number): number;
		time(): number;
		figures(): number;
		state(): number;
		head(): number;
		reading(): number;
		stuck(): boolean;
		lo(): number;
		hi(): number;
		cells(from: number, count: number): Uint8Array;
		line(): number;
		last_figures(count: number): string;
	}

	export class MonkeysList {
		constructor(lmax: number);
		free(): void;
		depth(): number;
		rows(): string;
		totals(): string;
		below(input: string): string;
		at(row: string): string;
		window(row: string, count: number, column: string, columns: number): string;
	}
}

declare module "@zeyaddeeb/wasm/crdt" {
	export default function init(): Promise<unknown>;

	export class RgaDocument {
		constructor(siteId: number);
		free(): void;
		insert(position: number, value: string): string;
		delete(position: number): string | undefined;
		apply_remote(opJson: string): void;
		apply_batch(opsJson: string): void;
		export_ops(): string;
		inspect(): string;
		is_empty(): boolean;
		len(): number;
		text(): string;
	}
}
