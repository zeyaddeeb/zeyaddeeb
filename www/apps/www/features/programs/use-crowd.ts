"use client";

import {
	type RefObject,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { rgba } from "./model";
import type {
	Edit,
	FromWorker,
	Picked,
	Picture,
	Round,
	Slot,
	ToWorker,
} from "./protocol";

export const TONES = [
	"--ep-tone-0",
	"--ep-tone-1",
	"--ep-tone-2",
	"--ep-tone-3",
	"--ep-tone-4",
];

const MAX_RES = 1100;

interface State {
	round: Round | null;
	pictures: [Picture | null, Picture | null];
	failed: boolean;
}

const BLANK: State = { round: null, pictures: [null, null], failed: false };

export interface CrowdLink {
	state: State;
	edit: (...edits: Edit[]) => void;
	fit: (slot: Slot, size: number) => void;
	pick: (slot: Slot, x: number, y: number) => void;
	leave: () => void;
}

export function useCrowd(
	root: RefObject<HTMLElement | null>,
	onPick: (picked: Picked | null) => void,
): CrowdLink {
	const [state, setState] = useState(BLANK);
	const worker = useRef<Worker | null>(null);
	const outbox = useRef<ToWorker[]>([]);
	const asked = useRef(0);
	const heard = useRef(onPick);

	heard.current = onPick;

	const send = useCallback((message: ToWorker) => {
		if (worker.current) worker.current.postMessage(message);
		else outbox.current.push(message);
	}, []);

	useEffect(() => {
		const el = root.current;

		if (!el) return;

		const css = getComputedStyle(el);
		const made = new Worker(new URL("./worker.ts", import.meta.url), {
			type: "module",
		});

		made.onmessage = ({ data }: MessageEvent<FromWorker>) => {
			if (data.type === "picked") {
				if (data.id === asked.current) heard.current(data.picked);
				return;
			}

			if (data.type === "error") {
				setState((was) => ({ ...was, failed: true }));
				return;
			}

			if (data.type === "picture") {
				setState((was) => ({
					...was,
					pictures:
						data.slot === 0
							? [data.picture, was.pictures[1]]
							: [was.pictures[0], data.picture],
				}));
				return;
			}

			setState((was) => ({
				...was,
				round: data.round,
				pictures: [
					data.pictures[0] ?? was.pictures[0],
					data.pictures[1] ?? was.pictures[1],
				],
			}));
		};
		made.onerror = () => setState((was) => ({ ...was, failed: true }));
		made.postMessage({
			type: "open",
			palette: new Uint32Array(
				TONES.map((tone) => rgba(css.getPropertyValue(tone))),
			),
		} satisfies ToWorker);

		for (const message of outbox.current.splice(0)) made.postMessage(message);

		worker.current = made;

		return () => {
			worker.current = null;
			made.terminate();
			setState(BLANK);
		};
	}, [root]);

	const edit = useCallback(
		(...edits: Edit[]) => {
			asked.current += 1;
			heard.current(null);
			send({ type: "edit", edits });
		},
		[send],
	);

	const fit = useCallback(
		(slot: Slot, size: number) => {
			const dpr = Math.min(window.devicePixelRatio || 1, 2);

			send({
				type: "size",
				slot,
				size,
				res: Math.min(Math.round(size * dpr), MAX_RES),
			});
		},
		[send],
	);

	const pick = useCallback(
		(slot: Slot, x: number, y: number) => {
			asked.current += 1;
			send({ type: "pick", id: asked.current, slot, x, y });
		},
		[send],
	);

	const leave = useCallback(() => {
		asked.current += 1;
		heard.current(null);
	}, []);

	return { state, edit, fit, pick, leave };
}
