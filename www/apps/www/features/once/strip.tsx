import type { CSSProperties } from "react";
import { TICKS } from "./universe";

interface StripProps {
	branches: Float64Array[];
	now: number | null;
	nows: { id: number; t: number }[];
	sweep: number | null;
}

export function Strip({ branches, now, nows, sweep }: StripProps) {
	const totals = Array.from({ length: TICKS }, (_, t) =>
		branches.reduce((sum, b) => sum + b[t], 0),
	);
	const most = Math.max(...totals);

	return (
		<div className="ea-strip" aria-hidden="true">
			<div className="ea-strip__bars">
				<span
					className="ea-strip__sweep"
					data-on={sweep !== null}
					style={{ "--k": (sweep ?? 0).toFixed(4) } as CSSProperties}
				/>
				{totals.map((total, t) => {
					let branch = 0;
					branches.forEach((b, i) => {
						if (b[t] > branches[branch][t]) branch = i;
					});
					return (
						<span
							key={t}
							className="ea-bar"
							data-branch={branch}
							data-now={now === t}
							style={
								{
									"--h": most > 0 ? (total / most).toFixed(4) : "0",
								} as CSSProperties
							}
						/>
					);
				})}
			</div>
			<div className="ea-strip__nows">
				{nows.map((n, i) => (
					<span
						key={n.id}
						className="ea-strip__now"
						style={
							{
								"--t": ((n.t + 0.5) / TICKS).toFixed(4),
								"--age": ((nows.length - 1 - i) / nows.length).toFixed(3),
							} as CSSProperties
						}
					/>
				))}
			</div>
			<div className="ea-strip__axis">
				<span>Moment 1</span>
				<span className="ea-strip__caption">counted by the candle</span>
				<span>{TICKS}</span>
			</div>
		</div>
	);
}
