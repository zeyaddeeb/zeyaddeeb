"use client";

import { useCallback, useEffect, useRef } from "react";
import type { Layout } from "./atelier";
import type { FromWorker, Sewn, ToWorker } from "./protocol";

export function useTailor(onSewn: (sewn: Sewn, layout: Layout) => void) {
	const worker = useRef<Worker | null>(null);
	const busy = useRef<ToWorker | null>(null);
	const next = useRef<ToWorker | null>(null);
	const heard = useRef(onSewn);

	heard.current = onSewn;

	const pump = useCallback(() => {
		if (busy.current || !next.current || !worker.current) return;

		busy.current = next.current;
		next.current = null;
		worker.current.postMessage(busy.current);
	}, []);

	useEffect(() => {
		const made = new Worker(new URL("./worker.ts", import.meta.url), {
			type: "module",
		});

		made.onmessage = ({ data }: MessageEvent<FromWorker>) => {
			const asked = busy.current;

			busy.current = null;
			pump();

			if (asked) heard.current(data, asked.layout);
		};
		worker.current = made;
		pump();

		return () => {
			made.terminate();
			worker.current = null;
			next.current ??= busy.current;
			busy.current = null;
		};
	}, [pump]);

	return useCallback(
		(layout: Layout, rough: boolean) => {
			next.current = { layout, rough };
			pump();
		},
		[pump],
	);
}
