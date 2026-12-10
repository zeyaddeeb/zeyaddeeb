"use client";

import { type CSSProperties, useSyncExternalStore } from "react";
import { EL, KIND, NZCV, SP } from "./capture";
import { hex, short } from "./names";
import { EMPTY, type Store } from "./snapshot";
import { duration } from "./timebase";

const NAMES = [
	...Array.from({ length: 31 }, (_, i) => `x${i}`),
	"sp",
	"nzcv",
	"el",
];

function Hex({ lo, hi }: { lo: number; hi: number }) {
	const text =
		hi.toString(16).padStart(8, "0") + lo.toString(16).padStart(8, "0");
	const lead = text.match(/^0*/)?.[0].length ?? 0;
	const cut = Math.min(lead, 15);

	return (
		<span
			className="pi-reg__value"
			data-ink
			style={{ "--lead": cut } as CSSProperties}
		>
			{text}
		</span>
	);
}

function flags(value: number) {
	return ["N", "Z", "C", "V"]
		.map((f, i) => ((value >> (3 - i)) & 1 ? f : f.toLowerCase()))
		.join("");
}

export function Registers({ store }: { store: Store }) {
	const snap = useSyncExternalStore(store.subscribe, store.get, () => EMPTY);
	const r = snap.registers;

	return (
		<section className="pi-regs" aria-label="Core 0 registers">
			<p className="pi-label">Core 0 registers</p>
			<dl className="pi-reg-grid">
				{NAMES.map((name, i) => {
					if (i === NZCV || i === EL) return null;

					return (
						<div
							key={name}
							className="pi-reg"
							data-fresh={snap.fresh[i] || undefined}
						>
							<dt>{name}</dt>
							<dd>
								<Hex lo={r[i * 2]} hi={r[i * 2 + 1]} />
							</dd>
						</div>
					);
				})}
				<div className="pi-reg" data-fresh={snap.fresh[NZCV] || undefined}>
					<dt>nzcv</dt>
					<dd>
						<span className="pi-reg__value">{flags(r[NZCV * 2])}</span>
					</dd>
				</div>
				<div className="pi-reg" data-fresh={snap.fresh[EL] || undefined}>
					<dt>el</dt>
					<dd>
						<span className="pi-reg__value">EL{r[EL * 2]}</span>
					</dd>
				</div>
			</dl>
			<p className="sr-only">Stack pointer {hex(r[SP * 2])}</p>
		</section>
	);
}

const VERBS: Record<number, string> = {
	[KIND.read]: "read",
	[KIND.write]: "write",
	[KIND.posted]: "posted",
	[KIND.fault]: "fault",
};

export function BusLog({ store }: { store: Store }) {
	const snap = useSyncExternalStore(store.subscribe, store.get, () => EMPTY);

	return (
		<section className="pi-buslog" aria-label="Bus transactions">
			<p className="pi-label">Last on the bus</p>
			<ol className="pi-buslog__rows">
				{snap.bus.map((entry) => (
					<li
						key={entry.key}
						className="pi-busrow"
						data-remote={entry.remote || undefined}
						data-kind={entry.kind}
						data-arrived={entry.arrived || undefined}
					>
						<span className="pi-busrow__ago">
							{duration(-entry.time, 2)} ago
						</span>
						<span className="pi-busrow__verb">{VERBS[entry.kind] ?? ""}</span>
						<span className="pi-busrow__where">
							{entry.place.block} {short(entry.place)}
						</span>
						<span className="pi-busrow__value">
							{hex(entry.value >>> 0, 8)}
							{entry.meaning ? ` ${entry.meaning}` : ""}
						</span>
						<span className="pi-busrow__time">
							{entry.arrived ? duration(entry.latency, 3) : "in flight"}
						</span>
					</li>
				))}
			</ol>
		</section>
	);
}

export function Printed({ store }: { store: Store }) {
	const snap = useSyncExternalStore(store.subscribe, store.get, () => EMPTY);
	const lines = snap.printed.split("\n").slice(-3);

	while (lines.length < 3) lines.unshift("");

	return (
		<output className="pi-printed" aria-label="UART output">
			{lines.map((line, i) => (
				<span
					key={`${i}:${line}`}
					className="pi-printed__line"
					data-empty={(!snap.printed && i === 2) || undefined}
				>
					{!snap.printed && i === 2 ? "nothing yet" : line || " "}
				</span>
			))}
		</output>
	);
}
