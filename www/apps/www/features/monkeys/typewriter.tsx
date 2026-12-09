"use client";

import { Suspense, use, useEffect, useEffectEvent, useRef } from "react";
import { PRESETS } from "./facts";
import { type Digit, digitFor, grouped, KEYS } from "./keys";
import type { Tally } from "./monkey";
import type { Judged } from "./protocol";
import { type LineView, type Reading, symbol } from "./reading";
import { type RunView, TAPE_CELLS, TAPE_SLOTS, useRun } from "./use-run";
import { type Said, say } from "./verdict";

export interface Request {
	digits: string;
	reading: Reading;
	promise: Promise<Judged> | null;
}

export interface Struck {
	digit: Digit;
	landed: boolean;
	at: number;
}

interface TypePanelProps {
	reading: Reading;
	request: Request;
	stale: boolean;
	ready: boolean;
	struck: Struck | null;
	monkey: boolean;
	tally: Tally;
	onKey: (digit: Digit) => void;
	onBack: () => void;
	onClear: () => void;
	onLoad: (digits: string) => void;
	onMonkey: () => void;
}

const PRINTED_SLOTS = Array.from({ length: 16 }, (_, i) => `printed-${i}`);

const cellText = (v: number) => (v === 0 ? "" : symbol(v));

function Card({ reading, active }: { reading: Reading; active: number }) {
	const clash = new Set(reading.clash ?? []);
	const partial = reading.partial;
	const rows: (LineView | null)[] = [...reading.lines];
	if (partial) rows.push(null);

	return (
		<div className="mk-card">
			<div className="mk-card__head mk-eyebrow" aria-hidden="true">
				<span>in</span>
				<span>reads</span>
				<span>prints</span>
				<span>moves</span>
				<span>then</span>
			</div>
			<ol className="mk-card__lines">
				{rows.map((line, i) =>
					line ? (
						<li
							key={`${i}-${line.digits}`}
							className="mk-card__line"
							data-active={i === active || undefined}
							data-clash={clash.has(i) || undefined}
						>
							<span>q{line.state}</span>
							<span>{symbol(line.read)}</span>
							<span data-figure={line.figure || undefined}>
								{symbol(line.print)}
							</span>
							<span>{line.step}</span>
							<span>q{line.next}</span>
						</li>
					) : partial ? (
						<li key="partial" className="mk-card__line" data-partial="">
							<span>{partial.state > 0 ? `q${partial.state}` : "·"}</span>
							<span>
								{["read", "print", "step", "next"].includes(partial.part)
									? symbol(partial.read)
									: "·"}
							</span>
							<span>
								{["print", "step", "next"].includes(partial.part)
									? symbol(partial.print)
									: "·"}
							</span>
							<span>{partial.step ?? "·"}</span>
							<span>{partial.next > 0 ? `q${partial.next}` : "·"}</span>
						</li>
					) : null,
				)}
			</ol>
		</div>
	);
}

function Tape({ run }: { run: RunView | null }) {
	const cells = run?.cells ?? Array.from({ length: TAPE_CELLS }, () => 0);
	const middle = Math.floor(TAPE_CELLS / 2);

	return (
		<div className="mk-tape" data-halted={run?.halted || undefined}>
			<div className="mk-tape__cells" aria-hidden="true">
				{cells.map((v, i) => (
					<span
						key={TAPE_SLOTS[i]}
						className="mk-tape__cell"
						data-head={i === middle || undefined}
						data-v={v}
					>
						{cellText(v)}
					</span>
				))}
			</div>
			<p className="mk-tape__status">
				{run ? (
					<>
						<span>{`q${run.state}`}</span>
						<span>{`step ${grouped(run.time)}`}</span>
						<span>
							{`${run.figures === 1 ? "figure" : "figures"} ${grouped(run.figures)}`}
						</span>
						<span className="mk-tape__printed" aria-hidden="true">
							{PRINTED_SLOTS.map((slot, i) => (
								<span key={slot}>
									{run.printed.padStart(PRINTED_SLOTS.length, " ")[i]}
								</span>
							))}
						</span>
					</>
				) : (
					<span>Tape is blank</span>
				)}
			</p>
		</div>
	);
}

function SaidLine({ said, stale }: { said: Said; stale: boolean }) {
	return (
		<div
			className="mk-verdict"
			data-tone={said.tone}
			data-stale={stale || undefined}
			aria-live="polite"
		>
			<p className="mk-verdict__head">{said.head}</p>
			<p className="mk-verdict__detail">{said.detail}</p>
		</div>
	);
}

function Judgement({ request, stale }: { request: Request; stale: boolean }) {
	const judged = request.promise ? use(request.promise) : null;
	return <SaidLine said={say(request.reading, judged)} stale={stale} />;
}

function BackIcon() {
	return (
		<svg viewBox="0 0 24 24" aria-hidden="true" className="mk-icon">
			<path
				d="M9 6h11v12H9l-6-6z"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.8"
				strokeLinejoin="round"
			/>
			<path
				d="M12 9.5l5 5m0-5l-5 5"
				stroke="currentColor"
				strokeWidth="1.8"
				strokeLinecap="round"
			/>
		</svg>
	);
}

export function TypePanel({
	reading,
	request,
	stale,
	ready,
	struck,
	monkey,
	tally,
	onKey,
	onBack,
	onClear,
	onLoad,
	onMonkey,
}: TypePanelProps) {
	const run = useRun(reading.digits, reading.machine);
	const root = useRef<HTMLDivElement>(null);

	const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
		if (event.metaKey || event.ctrlKey || event.altKey || monkey) return;
		if (event.key === "Backspace") {
			event.preventDefault();
			onBack();
			return;
		}
		if (event.key === "Escape") {
			onClear();
			return;
		}
		const digit = digitFor(event.key);
		if (!digit) return;
		event.preventDefault();
		if (ready && reading.allowed.includes(digit)) onKey(digit);
	});

	useEffect(() => {
		const node = root.current;
		if (!node) return;
		const listen = (event: KeyboardEvent) => onKeyDown(event);
		node.addEventListener("keydown", listen);
		return () => node.removeEventListener("keydown", listen);
	}, []);

	return (
		<div className="mk-type" ref={root}>
			<div className="mk-type__top">
				<p className="mk-eyebrow">Description number</p>
				<div className="mk-presets">
					{PRESETS.map((p) => (
						<button
							key={p.id}
							type="button"
							className="mk-chip"
							aria-pressed={reading.digits === p.digits}
							disabled={!ready || monkey}
							onClick={() => onLoad(p.digits)}
						>
							{p.label}
						</button>
					))}
				</div>
			</div>

			<output
				className="mk-paper"
				aria-label="Typed description number. Press a key, or type A C D L R N ; or 1 to 7."
			>
				<span className="mk-paper__letters">
					<span className="mk-paper__typed">{reading.letters}</span>
				</span>
				<span className="mk-paper__digits">
					<span>{reading.digits || " "}</span>
					<span className="mk-paper__count">
						{reading.digits.length === 1
							? "1 digit"
							: reading.digits
								? `${reading.digits.length} digits`
								: ""}
					</span>
				</span>
			</output>

			<Card reading={reading} active={run?.line ?? -1} />
			<Tape run={run} />

			<Suspense
				fallback={
					<SaidLine
						said={{ tone: "typing", head: "Running", detail: "" }}
						stale={false}
					/>
				}
			>
				<Judgement request={request} stale={stale} />
			</Suspense>

			<fieldset className="mk-keys">
				<legend className="sr-only">Typewriter keys</legend>
				{KEYS.map((k) => {
					const open = ready && !monkey && reading.allowed.includes(k.digit);
					const hit = struck?.digit === k.digit ? struck : null;
					return (
						<button
							key={k.digit}
							type="button"
							className="mk-key"
							aria-label={`${k.letter === ";" ? "semicolon" : k.letter}, digit ${k.digit}`}
							aria-disabled={!open}
							data-jammed={!reading.allowed.includes(k.digit) || undefined}
							data-struck={hit ? (hit.landed ? "landed" : "jammed") : undefined}
							onClick={() => {
								if (open) onKey(k.digit);
							}}
						>
							<span className="mk-key__letter">{k.letter}</span>
							<span className="mk-key__digit">{k.digit}</span>
						</button>
					);
				})}
				<button
					type="button"
					className="mk-key mk-key--edit"
					aria-label="Delete last digit"
					disabled={!reading.digits || monkey}
					onClick={onBack}
				>
					<BackIcon />
				</button>
			</fieldset>

			<div className="mk-monkey">
				<button
					type="button"
					className="mk-chip mk-monkey__toggle"
					aria-pressed={monkey}
					disabled={!ready}
					onClick={onMonkey}
				>
					{monkey ? "Stop the monkey" : "Let a monkey type"}
				</button>
				<button
					type="button"
					className="mk-chip"
					disabled={!reading.digits || monkey}
					onClick={onClear}
				>
					New sheet
				</button>
				<p className="mk-monkey__tally">
					<span>
						{tally.presses > 0
							? [
									`${grouped(tally.presses)} ${tally.presses === 1 ? "key" : "keys"}`,
									`${grouped(tally.jammed)} jammed`,
									`${grouped(tally.numbers)} ${tally.numbers === 1 ? "number" : "numbers"}`,
								].join("  ·  ")
							: "Keys that would break the grammar jam."}
					</span>
					<span>
						{tally.presses > 0
							? `${grouped(tally.listed)} on the list${tally.best !== null ? `  ·  best row ${grouped(tally.best)}` : ""}`
							: "It types on while a line is missing."}
					</span>
				</p>
			</div>
		</div>
	);
}
