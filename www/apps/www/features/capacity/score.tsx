import { money } from "./format";

export interface ScoreRow {
	label: string;
	total: number | null;
	note?: string;
	tone: "line" | "ink";
	floor?: number | null;
	format?: (n: number) => string;
}

export interface Meter {
	used: number;
	cap: number;
}

function share(value: number, max: number): number {
	return max > 0 ? Math.min(1, value / max) : 0;
}

export function Score({
	rows,
	carbon,
	verdict,
	won,
	scale,
}: {
	rows: ScoreRow[];
	carbon: Meter | null;
	verdict: string;
	won: boolean;
	scale?: number;
}) {
	const max = scale ?? Math.max(...rows.map((r) => r.total ?? 0), 1);

	return (
		<div className="cc-score">
			<dl>
				{rows.map((row) => (
					<div
						key={row.label}
						className="cc-bar"
						data-tone={row.tone}
						data-hidden={row.total === null || undefined}
					>
						<dt>{row.label}</dt>
						<dd className="cc-bar-track">
							<span
								style={{
									transform: `scaleX(${row.total === null ? 1 : share(row.total, max)})`,
								}}
							/>
							{row.floor ? (
								<i
									className="cc-bar-floor"
									style={{
										transform: `translateX(${share(row.floor, max) * 100}%)`,
									}}
								/>
							) : null}
						</dd>
						<dd className="cc-bar-value">
							{row.total === null ? "?" : (row.format ?? money)(row.total)}
							{row.note ? <small>{row.note}</small> : null}
						</dd>
					</div>
				))}
				{carbon ? (
					<div
						className="cc-bar"
						data-tone="carbon"
						data-over={carbon.used > carbon.cap + 1e-6 || undefined}
					>
						<dt>CO₂</dt>
						<dd className="cc-bar-track">
							<span
								style={{
									transform: `scaleX(${share(carbon.used, carbon.cap)})`,
								}}
							/>
						</dd>
						<dd className="cc-bar-value">
							{carbon.used.toFixed(1)} / {carbon.cap} t
						</dd>
					</div>
				) : null}
			</dl>
			<p className="cc-verdict" data-won={won || undefined}>
				{verdict}
			</p>
		</div>
	);
}
