import type { CSSProperties, ReactNode } from "react";
import type { Part } from "./universe";
import { type Mode, NAMES, type Segment } from "./words";

const GLYPHS: Record<Part, ReactNode> = {
	candle: (
		<>
			<rect x="5" y="7" width="6" height="9" />
			<path d="M5.5 5.5h5L8 0z" className="ea-glyph__flame" />
		</>
	),
	pendulum: (
		<>
			<path d="M3 0.75h10M8 0.75l3 10" className="ea-glyph__line" />
			<circle cx="11.2" cy="12" r="3" className="ea-glyph__bob" />
		</>
	),
	top: (
		<>
			<path d="M8 8V1a7 7 0 0 1 6.06 10.5z" className="ea-glyph__red" />
			<path d="M8 8l6.06 3.5a7 7 0 0 1-12.12 0z" className="ea-glyph__yellow" />
			<path d="M8 8L1.94 11.5A7 7 0 0 1 8 1z" className="ea-glyph__blue" />
		</>
	),
	stone: (
		<rect x="2" y="2" width="12" height="12" className="ea-glyph__stone" />
	),
};

export function Glyph({ part }: { part: Part }) {
	return (
		<svg viewBox="0 0 16 16" className="ea-glyph" aria-hidden="true">
			{GLYPHS[part]}
		</svg>
	);
}

export function Words({ segments }: { segments: Segment[] }) {
	return segments.map((s, i) => {
		const key = `${i}`;
		if (typeof s === "string") return <span key={key}>{s}</span>;
		if ("power" in s)
			return <sup key={key}>{s.power < 0 ? `−${-s.power}` : `${s.power}`}</sup>;
		return (
			<span key={key} className="ea-chipped">
				<span className="ea-chip" data-branch={s.chip} />
				{s.text}
			</span>
		);
	});
}

interface ModesProps {
	mode: Mode;
	onMode: (mode: Mode) => void;
}

export function Modes({ mode, onMode }: ModesProps) {
	return (
		<fieldset className="ea-modes">
			<legend className="ea-sr">Whose physics</legend>
			<button
				type="button"
				className="ea-mode"
				aria-pressed={mode === "wheeler"}
				onClick={() => onMode("wheeler")}
			>
				<span className="ea-mode__name">Wheeler</span>
				<span className="ea-mode__what">every moment superposed</span>
			</button>
			<button
				type="button"
				className="ea-mode"
				aria-pressed={mode === "penrose"}
				onClick={() => onMode("penrose")}
			>
				<span className="ea-mode__name">Penrose</span>
				<span className="ea-mode__what">gravity keeps one</span>
			</button>
		</fieldset>
	);
}

interface ReadoutProps {
	mode: Mode;
	eyebrow: string;
	count: number;
	unit: string;
	sentence: Segment[];
	onAgain: () => void;
}

export function Readout({
	mode,
	eyebrow,
	count,
	unit,
	sentence,
	onAgain,
}: ReadoutProps) {
	return (
		<div className="ea-read">
			<p className="ea-eyebrow">{eyebrow}</p>
			<p className="ea-count" aria-live="polite">
				<span className="ea-count__n">{count}</span>
				<span className="ea-count__unit">{unit}</span>
			</p>
			<button
				type="button"
				className="ea-again"
				data-on={mode === "penrose"}
				tabIndex={mode === "penrose" ? 0 : -1}
				aria-hidden={mode !== "penrose"}
				onClick={onAgain}
			>
				Look again
			</button>
			<p className="ea-sentence">
				<Words segments={sentence} />
			</p>
		</div>
	);
}

interface LedgerRow {
	part: Part;
	held: number;
	shown: number;
}

interface LedgerProps {
	rows: LedgerRow[];
	clock: number | null;
	onPick: (j: number) => void;
}

export function Ledger({ rows, clock, onPick }: LedgerProps) {
	const most = Math.max(...rows.map((r) => r.held));
	return (
		<div className="ea-ledger">
			<p className="ea-eyebrow ea-ledger__head">
				<span>Time each one can tell</span>
				<span>bits</span>
			</p>
			{rows.map((row, j) => (
				<button
					key={row.part}
					type="button"
					className="ea-row"
					aria-pressed={clock === j}
					aria-label={`${NAMES[j]}: shows ${row.shown.toFixed(1)} bits of time, holds ${row.held.toFixed(1)}`}
					onClick={() => onPick(j)}
				>
					<Glyph part={row.part} />
					<span className="ea-row__name">{NAMES[j]}</span>
					<span
						className="ea-row__bar"
						style={
							{
								"--shown": (most > 0 ? row.shown / most : 0).toFixed(4),
								"--held": (most > 0 ? row.held / most : 0).toFixed(4),
							} as CSSProperties
						}
					>
						<span className="ea-row__fill" />
						{row.held - row.shown > 0.05 ? (
							<span className="ea-row__held" />
						) : null}
					</span>
					<span className="ea-row__value">
						{row.held - row.shown > 0.05
							? `${row.shown.toFixed(1)} of ${row.held.toFixed(1)}`
							: row.shown.toFixed(1)}
					</span>
				</button>
			))}
			<p className="ea-ledger__key">
				<span className="ea-ledger__swatch" /> what its face shows
				<span className="ea-ledger__tick" /> what it holds
			</p>
		</div>
	);
}

interface RunProps {
	ticks: number;
	change: number;
	running: boolean;
	onRun: () => void;
}

export function Run({ ticks, change, running, onRun }: RunProps) {
	return (
		<div className="ea-run">
			<button
				type="button"
				className="ea-run__go"
				onClick={onRun}
				disabled={running}
			>
				Let time pass
			</button>
			<dl className="ea-run__log" aria-live="polite">
				<dt>ticks run</dt>
				<dd>{ticks}</dd>
				<dt>largest change</dt>
				<dd>{change.toFixed(12)}</dd>
			</dl>
		</div>
	);
}
