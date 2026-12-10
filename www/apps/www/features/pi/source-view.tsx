"use client";

import {
	type CSSProperties,
	useLayoutEffect,
	useRef,
	useSyncExternalStore,
} from "react";
import { RUN } from "./capture";
import { hex } from "./names";
import { codeAt, FILE_LINES, fileName, functionName } from "./program";
import { EMPTY, type Store } from "./snapshot";
import { duration } from "./timebase";

const LINE_HEIGHT = 18;
const CODE_PAD = 6;

export function SourceView({ store }: { store: Store }) {
	const snap = useSyncExternalStore(store.subscribe, store.get, () => EMPTY);
	const box = useRef<HTMLDivElement>(null);
	const code = snap.pc === null ? null : codeAt(snap.pc);
	const top = snap.frames[0] ?? null;
	const file = top ? top[0] : 1;
	const line = top ? top[1] : 0;
	const lines = FILE_LINES[file] ?? [];
	const crumbs = [...snap.frames].reverse();
	const labels = crumbs.length
		? crumbs.map(([f, l]) => `${fileName(f)}:${l}`)
		: [fileName(file)];
	const text = labels.join(" / ");
	const trail = {
		text,
		lead: text.length - (labels.at(-1)?.length ?? 0),
		title: crumbs.map(([, , fn]) => functionName(fn)).join(" / "),
	};
	const asleep =
		snap.state === RUN.waitEvent || snap.state === RUN.waitInterrupt;

	useLayoutEffect(() => {
		const node = box.current;

		if (!node || line === 0) return;

		const want = (line - 1) * LINE_HEIGHT - node.clientHeight * 0.38;
		const low = (line - 1) * LINE_HEIGHT - node.clientHeight + LINE_HEIGHT * 3;
		const high = (line - 1) * LINE_HEIGHT - LINE_HEIGHT * 2;

		if (node.scrollTop < low || node.scrollTop > high)
			node.scrollTop = Math.max(
				0,
				CODE_PAD + Math.round((want - CODE_PAD) / LINE_HEIGHT) * LINE_HEIGHT,
			);
	}, [line, file]);

	let status = "running";

	if (!snap.ready) status = "loading";
	else if (asleep) status = "asleep in wfe until the timer's next event";
	else if (snap.state === RUN.off) status = "off";
	else if (snap.stall !== null)
		status = `stalled ${duration(snap.stall)} more, waiting for RP1`;

	return (
		<section className="pi-source" aria-label="Source code">
			<header className="pi-source__head">
				<p className="pi-label">Source</p>
				<p className="pi-crumbs" title={trail.title}>
					<span
						className="pi-crumbs__trail"
						data-ink
						style={{ "--lead": trail.lead } as CSSProperties}
					>
						{trail.text}
					</span>
				</p>
			</header>
			<div className="pi-source__lines" ref={box} tabIndex={-1}>
				<pre className="pi-code">
					{lines.map((text, i) => {
						const n = i + 1;

						return (
							<span
								key={n}
								className="pi-code__line"
								data-here={n === line || undefined}
								data-asleep={(n === line && asleep) || undefined}
							>
								<span className="pi-code__number" aria-hidden="true">
									{n}
								</span>
								{text || " "}
							</span>
						);
					})}
				</pre>
			</div>
			<footer className="pi-source__foot">
				<span className="pi-instr">
					<span className="pi-instr__pc">
						{code ? hex(code.pc, 5) : "0x00000"}
					</span>
					<span className="pi-instr__word">
						{code ? code.word.toString(16).padStart(8, "0") : "········"}
					</span>
					<span className="pi-instr__text">{code?.text ?? "reset"}</span>
				</span>
				<span
					className="pi-status"
					data-state={asleep ? "asleep" : snap.stall !== null ? "stall" : "run"}
				>
					{status}
				</span>
			</footer>
		</section>
	);
}
