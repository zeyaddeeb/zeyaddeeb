"use client";

import type { MonkeysRun } from "@zeyaddeeb/wasm";
import { useEffect, useState } from "react";
import { useReducedMotion } from "@/lib/hooks/use-animation-activity";
import { useWasm } from "@/lib/hooks/use-wasm";

export const TAPE_CELLS = 21;
export const TAPE_SLOTS = Array.from(
	{ length: TAPE_CELLS },
	(_, i) => `cell-${i}`,
);
const STEP_MS = 140;
const CALM_MS = 700;

export interface RunView {
	digits: string;
	from: number;
	cells: number[];
	head: number;
	state: number;
	reading: number;
	time: number;
	figures: number;
	line: number;
	halted: boolean;
	printed: string;
}

function view(digits: string, run: MonkeysRun): RunView {
	const head = run.head();
	const from = head - Math.floor(TAPE_CELLS / 2);
	return {
		digits,
		from,
		cells: [...run.cells(from, TAPE_CELLS)],
		head,
		state: run.state(),
		reading: run.reading(),
		time: run.time(),
		figures: run.figures(),
		line: run.line(),
		halted: run.stuck(),
		printed: run.last_figures(16),
	};
}

export function useRun(digits: string, machine: boolean) {
	const { wasm } = useWasm();
	const reduced = useReducedMotion();
	const [shown, setShown] = useState<RunView | null>(null);

	useEffect(() => {
		if (!wasm || !machine) {
			setShown(null);
			return;
		}
		const run = new wasm.MonkeysRun(digits);
		setShown(view(digits, run));
		const id = setInterval(
			() => {
				if (run.stuck()) return;
				run.step(1);
				setShown(view(digits, run));
			},
			reduced ? CALM_MS : STEP_MS,
		);
		return () => {
			clearInterval(id);
			run.free();
		};
	}, [wasm, digits, machine, reduced]);

	return shown && shown.digits === digits && machine ? shown : null;
}
