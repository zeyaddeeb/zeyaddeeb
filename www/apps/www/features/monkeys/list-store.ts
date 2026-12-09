import { useSyncExternalStore } from "react";
import { CENSUS } from "./census-data";
import type { FromWorker, Judged, RowView, ToWorker } from "./protocol";
import { SPAN } from "./protocol";

export interface ListState {
	ready: boolean;
	failed: boolean;
	first: number;
	rows: readonly RowView[];
	pending: boolean;
}

const INITIAL: ListState = {
	ready: false,
	failed: false,
	first: 1,
	rows: CENSUS.first.slice(0, SPAN).map((r) => ({
		row: String(r.row),
		digits: r.dn,
		proof: r.proof,
		cells: r.figures.slice(0, SPAN),
	})),
	pending: false,
};

const RELEASE_MS = 4000;

let state = INITIAL;
let worker: Worker | null = null;
let release: ReturnType<typeof setTimeout> | null = null;
let serial = 0;
let inFlight: number | null = null;
let queued: number | null = null;
const listeners = new Set<() => void>();
const outbox: ToWorker[] = [];
const judging = new Map<
	number,
	{ resolve: (j: Judged) => void; reject: (e: Error) => void }
>();
const judged = new Map<string, Promise<Judged>>();

function set(next: Partial<ListState>) {
	state = { ...state, ...next };
	for (const l of listeners) l();
}

function send(message: ToWorker) {
	if (worker) worker.postMessage(message);
	else outbox.push(message);
}

function request(first: number) {
	inFlight = first;
	serial += 1;
	send({ type: "window", id: serial, first });
}

function onMessage(event: MessageEvent<FromWorker>) {
	const m = event.data;

	if (m.type === "ready") {
		set({ ready: true });
		return;
	}

	if (m.type === "error") {
		set({ failed: true, pending: false });
		for (const p of judging.values()) p.reject(new Error(m.message));
		judging.clear();
		return;
	}

	if (m.type === "judge") {
		judging.get(m.id)?.resolve(m.judged);
		judging.delete(m.id);
		return;
	}

	inFlight = null;
	if (queued !== null && queued !== m.first) {
		const next = queued;
		queued = null;
		set({ first: m.first, rows: m.rows });
		request(next);
		return;
	}
	queued = null;
	set({ first: m.first, rows: m.rows, pending: false });
}

function start() {
	if (release) {
		clearTimeout(release);
		release = null;
	}
	if (worker) return;
	worker = new Worker(new URL("./worker.ts", import.meta.url), {
		type: "module",
	});
	worker.onmessage = onMessage;
	for (const message of outbox.splice(0)) worker.postMessage(message);
	if (state.first !== INITIAL.first && inFlight === null) request(state.first);
}

function stop() {
	release = setTimeout(() => {
		worker?.terminate();
		worker = null;
		inFlight = null;
		queued = null;
		judged.clear();
		for (const p of judging.values()) p.reject(new Error("closed"));
		judging.clear();
		state = { ...state, ready: false, pending: false };
	}, RELEASE_MS);
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	start();
	return () => {
		listeners.delete(listener);
		if (listeners.size === 0) stop();
	};
}

const snapshot = () => state;
const serverSnapshot = () => INITIAL;

export function useList() {
	return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

export function show(first: number) {
	if (first === state.first && !state.pending) return;
	set({ pending: true });
	if (inFlight !== null) {
		queued = first;
		return;
	}
	request(first);
}

export function judge(digits: string): Promise<Judged> {
	const cached = judged.get(digits);
	if (cached) return cached;
	const promise = new Promise<Judged>((resolve, reject) => {
		serial += 1;
		judging.set(serial, { resolve, reject });
		send({ type: "judge", id: serial, digits });
	});
	judged.set(digits, promise);
	promise.catch(() => judged.delete(digits));
	return promise;
}
