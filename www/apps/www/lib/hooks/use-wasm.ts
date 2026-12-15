"use client";

import { useEffect, useSyncExternalStore } from "react";

interface WasmModule {
	default: () => Promise<unknown>;
}

interface WasmState<T> {
	wasm?: T;
	loading: boolean;
	error?: string;
}

function createWasmStore<T extends WasmModule>(load: () => Promise<T>) {
	const initial: WasmState<T> = { loading: true };
	const listeners = new Set<() => void>();
	let state = initial;
	let requested = false;

	const settle = (next: WasmState<T>) => {
		state = next;

		for (const listener of listeners) listener();
	};

	const request = async () => {
		if (requested) return;

		requested = true;

		try {
			const wasm = await load();

			await wasm.default();
			settle({ wasm, loading: false });
		} catch (err) {
			console.error("Failed to load WASM module:", err);
			settle({ loading: false, error: String(err) });
		}
	};

	const subscribe = (listener: () => void) => {
		listeners.add(listener);

		return () => {
			listeners.delete(listener);
		};
	};

	const current = () => state;
	const server = () => initial;

	return {
		use: (wanted = true) => {
			useEffect(() => {
				if (wanted) void request();
			}, [wanted]);

			return useSyncExternalStore(subscribe, current, server);
		},
		preload: () => void request(),
	};
}

const lab = createWasmStore(() => import("@zeyaddeeb/wasm"));
const crdt = createWasmStore(() => import("@zeyaddeeb/wasm/crdt"));

export const useWasm = lab.use;
export const preloadWasm = lab.preload;
export const useCrdtWasm = crdt.use;
