import type { Status } from "@zeyaddeeb/understudy";
import { type CSSProperties, useState } from "react";
import { PanelPager } from "./pager";
import { pageSlice, pagesOf } from "./paging";
import { inkTrend, type Night, nights } from "./script";
import { calendar, dayOfMonth, percent, plural } from "./words";

export const SLOTS = 14;
const SQUARES = 10;

function squares(night: Night): ("approved" | "edited" | "denied")[] {
	return [
		...Array<"approved">(night.approved).fill("approved"),
		...Array<"edited">(night.edited).fill("edited"),
		...Array<"denied">(night.denied).fill("denied"),
	].slice(0, SQUARES);
}

function describe(night: Night): string {
	const ink =
		night.editDistance === null
			? "nothing accepted"
			: `${percent(night.editDistance)} rewritten`;

	return `${calendar(night.date)}: ${ink}; ${night.approved} as written, ${night.edited} corrected, ${night.denied} sent back`;
}

function Reading({ status, known }: { status: Status | null; known: boolean }) {
	const last = status?.days.filter((d) => d.editDistance !== null).at(-1);
	const trend = status ? inkTrend(status.days) : null;

	if (!status || !last || last.editDistance === null)
		return (
			<p className="ob-reading">
				<span className="ob-reading__value" data-empty="true" />
				<span className="ob-reading__text">
					{known ? "No accepted lines yet, so no ink to measure." : ""}
				</span>
			</p>
		);

	return (
		<p className="ob-reading">
			<span className="ob-reading__value">{percent(last.editDistance)}</span>
			<span className="ob-reading__text">
				of each accepted line rewritten on {calendar(last.date)}
				{trend
					? `, ${trend.change <= 0 ? "down" : "up"} from ${percent(trend.first.editDistance ?? 0)} on ${calendar(trend.first.date)}`
					: ""}
				.
			</span>
		</p>
	);
}

export function Nights({
	status,
	known,
}: {
	status: Status | null;
	known: boolean;
}) {
	const [page, setPage] = useState(1);
	const days = status?.days ?? [];
	const pages = pagesOf(days.length, SLOTS);
	const at = Math.min(page, pages);
	const shown = nights(pageSlice(days, at, SLOTS), SLOTS);
	const pad = SLOTS - shown.length;
	const before = Array.from({ length: at > 1 ? pad : 0 }, (_, i) => i);
	const after = Array.from(
		{ length: pad - before.length },
		(_, i) => before.length + shown.length + i,
	);
	const first = shown[0];
	const last = shown.at(-1);
	const totals = status?.totals;

	const slot = (i: number) => (
		<li key={`slot-${i}`} className="ob-night" aria-hidden="true">
			<span className="ob-night__ink" />
			<span className="ob-night__tally" />
			<span className="ob-night__date" />
		</li>
	);

	return (
		<section className="ob-panel ob-nights" aria-labelledby="ob-nights-title">
			<div className="ob-panel__head">
				<h3 id="ob-nights-title" className="ob-label">
					Rehearsal reports
				</h3>
				{pages > 1 && first && last ? (
					<PanelPager
						label={`${calendar(first.date)}–${calendar(last.date)}`}
						page={at}
						pages={pages}
						what="nights"
						onPage={setPage}
					/>
				) : null}
			</div>
			<Reading status={status} known={known} />
			<div className="ob-chart">
				<ol className="ob-chart__nights">
					{before.map(slot)}
					{shown.map((night) => (
						<li key={night.date} className="ob-night">
							<span className="ob-sr">{describe(night)}</span>
							<span className="ob-night__ink">
								{night.editDistance === null ? null : (
									<span
										className="ob-night__bar"
										style={{ "--ob-ink": night.editDistance } as CSSProperties}
									/>
								)}
							</span>
							<span className="ob-night__tally" aria-hidden="true">
								{squares(night).map((verdict, i) => (
									<span
										key={`${verdict}-${i}`}
										className="ob-night__square"
										data-verdict={verdict}
									/>
								))}
							</span>
							<span className="ob-night__date" aria-hidden="true">
								{dayOfMonth(night.date)}
							</span>
						</li>
					))}
					{after.map(slot)}
				</ol>
				<span className="ob-chart__label" aria-hidden="true">
					Off book
				</span>
				<span className="ob-chart__line" aria-hidden="true" />
			</div>
			<p className="ob-key" aria-hidden="true">
				<span data-verdict="approved">As written</span>
				<span data-verdict="edited">Corrected</span>
				<span data-verdict="denied">Sent back</span>
			</p>
			<p className="ob-totals">
				{totals
					? `${plural(totals.proposed, "draft")} so far: ${totals.approved} as written, ${totals.edited} corrected, ${totals.denied} sent back.`
					: known
						? "No drafts yet."
						: ""}
			</p>
		</section>
	);
}
