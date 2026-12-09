import { memo } from "react";
import { SITE_IDS } from "./rule";
import { CLOUD, KNOT, tokens } from "./say";
import type { Step } from "./walk";

interface StripProps {
	steps: Step[];
	turn: number;
	onTurn: (turn: number) => void;
}

const ROW = { aws: 0, gcp: 1 } as const;

const SHORT = { aws: "AWS", gcp: "GCP" } as const;

export const Strip = memo(function Strip({ steps, turn, onTurn }: StripProps) {
	const points = steps
		.map((s, i) => `${i + 0.5} ${ROW[s.chosen.site] + 0.5}`)
		.join(" L");

	return (
		<div className="tt-strip">
			<div className="tt-strip__rows" aria-hidden="true">
				{SITE_IDS.map((site) => (
					<span key={site} className="tt-strip__row">
						<span className="tt-strip__long">{CLOUD[site]}</span>
						<span className="tt-strip__short">{SHORT[site]}</span>
					</span>
				))}
			</div>
			<fieldset className="tt-strip__turns">
				<legend className="sr-only">Turn</legend>
				<svg
					className="tt-strip__thread"
					viewBox={`0 0 ${steps.length} 2`}
					preserveAspectRatio="none"
					aria-hidden="true"
				>
					<path d={`M${points}`} />
				</svg>
				{steps.map((s, i) => (
					<button
						key={s.index}
						type="button"
						className="tt-turn"
						aria-pressed={i === turn}
						aria-label={`Turn ${i + 1}, ${tokens(s.chars)} tokens: ${KNOT[s.chosen.best.action]} on ${CLOUD[s.chosen.site]}`}
						onClick={() => onTurn(i)}
					>
						<span className="tt-turn__n" aria-hidden="true">
							{i + 1}
						</span>
						<span
							className="tt-knot"
							data-action={s.chosen.best.action}
							data-row={ROW[s.chosen.site]}
							aria-hidden="true"
						/>
					</button>
				))}
			</fieldset>
		</div>
	);
});
