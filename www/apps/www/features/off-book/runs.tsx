import type { Run, Status } from "@zeyaddeeb/understudy";
import { useState } from "react";
import { PanelPager } from "./pager";
import { pageSlice, pagesOf } from "./paging";
import { moment, onStage, plural, signed } from "./words";

const RUNS_PAGE = 3;

function Slip({ run }: { run: Run }) {
	const kinds = Object.entries(run.drift).sort(([a], [b]) =>
		a < b ? -1 : a > b ? 1 : 0,
	);

	return (
		<li className="ob-slip" data-on={run.promoted}>
			<p className="ob-slip__head">
				<span className="ob-slip__verdict">
					{run.promoted ? "Went on" : "Held back"}
				</span>
				<span>{moment(run.at)}</span>
			</p>
			<p className="ob-slip__loss">
				Trained on {plural(run.examples, "accepted line")}. Held-out loss{" "}
				<span className="ob-slip__value">{run.validLoss.toFixed(3)}</span>,
				against {run.servingLoss.toFixed(3)} for what was on stage.
			</p>
			{kinds.length > 0 ? (
				<p className="ob-drift__caption">Forgetting check, against the base</p>
			) : null}
			{kinds.length > 0 ? (
				<dl className="ob-drift">
					{kinds.map(([kind, rise]) => (
						<div
							key={kind}
							data-over={run.reasons.some((r) =>
								r.startsWith(`${kind} loss rose`),
							)}
						>
							<dt>{kind}</dt>
							<dd>{signed(rise)}</dd>
						</div>
					))}
				</dl>
			) : null}
			{run.reasons.length > 0 ? (
				<ul className="ob-slip__reasons">
					{run.reasons.map((reason) => (
						<li key={reason}>{reason}</li>
					))}
				</ul>
			) : null}
		</li>
	);
}

export function Runs({
	status,
	known,
}: {
	status: Status | null;
	known: boolean;
}) {
	const [page, setPage] = useState(1);
	const all = status?.runs ?? [];
	const pages = pagesOf(all.length, RUNS_PAGE);
	const at = Math.min(page, pages);
	const slice = pageSlice(all, at, RUNS_PAGE);
	const runs = [...slice].reverse();
	const to = all.length - (at - 1) * RUNS_PAGE;
	const from = to - slice.length + 1;

	return (
		<section className="ob-panel ob-runs" aria-labelledby="ob-runs-title">
			<div className="ob-panel__head">
				<h3 id="ob-runs-title" className="ob-label">
					Runs
				</h3>
				{pages > 1 ? (
					<PanelPager
						label={`${from}–${to} of ${all.length}`}
						page={at}
						pages={pages}
						what="runs"
						onPage={setPage}
					/>
				) : null}
			</div>
			<p className="ob-runs__lede">
				{!known
					? ""
					: status?.training
						? `Rehearsing now: ${status.training.phase}, step ${status.training.step} of ${status.training.iters}.`
						: `On stage: ${onStage(status?.serving ?? null)}.`}
			</p>
			{runs.length > 0 ? (
				<ol className="ob-slips">
					{runs.map((run) => (
						<Slip key={run.id} run={run} />
					))}
				</ol>
			) : known ? (
				<p className="ob-empty">
					No training runs yet. The first starts as soon as there are enough
					accepted lines.
				</p>
			) : null}
		</section>
	);
}
