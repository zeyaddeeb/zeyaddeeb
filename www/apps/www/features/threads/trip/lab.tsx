"use client";

import { useMemo, useState } from "react";
import { TripMap } from "./map";
import { Price } from "./price";
import { SITE_IDS, type SiteId } from "./rule";
import { CLOUD, line, tokens, verdict } from "./say";
import { Strip } from "./strip";
import { TALLY } from "./tally";
import {
	LINES,
	type Line,
	type Lines,
	PLAIN_SPEED,
	type Speed,
	STORY,
	TURNS,
	walk,
} from "./walk";
import "./trip.css";
import "./phone.css";

const SHORT: Record<SiteId, string> = { aws: "AWS", gcp: "GCP" };

const SPEEDS: { speed: Speed; label: string }[] = [
	{ speed: "amx", label: "With AMX" },
	{ speed: "plain", label: `${PLAIN_SPEED} tokens/s` },
];

type View = "map" | "price";

const VIEWS: { view: View; label: string }[] = [
	{ view: "map", label: "Map" },
	{ view: "price", label: "Price" },
];

export function TripLab() {
	const [turn, setTurn] = useState(0);
	const [lines, setLines] = useState<Lines[]>(STORY);
	const [speed, setSpeed] = useState<Speed>("amx");
	const [view, setView] = useState<View>("map");

	const steps = useMemo(() => walk(lines, speed), [lines, speed]);
	const step = steps[turn];
	const last = steps.length - 1;

	const setLine = (site: SiteId, value: Line) => {
		setLines((all) =>
			all.map((l, i) => (i === turn ? { ...l, [site]: value } : l)),
		);
	};

	const reset = () => {
		setLines(STORY);
		setTurn(0);
	};

	return (
		<div className="tc tt" data-view={view}>
			<div className="tc-weave tt-left">
				<Strip steps={steps} turn={turn} onTurn={setTurn} />

				<fieldset className="tc-plates tt-views">
					<legend className="sr-only">View</legend>
					{VIEWS.map((v) => (
						<button
							key={v.view}
							type="button"
							className="tc-plate"
							aria-pressed={view === v.view}
							onClick={() => setView(v.view)}
						>
							{v.label}
						</button>
					))}
				</fieldset>

				<TripMap step={step} />

				<div className="tt-lines">
					{SITE_IDS.map((site) => (
						<fieldset key={site} className="tt-line">
							<legend className="tt-line__label">
								<span className="tt-strip__long">Line at {CLOUD[site]}</span>
								<span className="tt-strip__short">{SHORT[site]}</span>
							</legend>
							<div className="tc-plates tt-line__plates">
								{LINES.map((value) => (
									<button
										key={value}
										type="button"
										className="tc-plate"
										aria-pressed={step.lines[site] === value}
										onClick={() => setLine(site, value)}
									>
										{value === 0 ? "None" : line(value)}
									</button>
								))}
							</div>
						</fieldset>
					))}
				</div>

				<div className="tc-controls tt-controls">
					<button
						type="button"
						className="tc-play"
						onClick={() => (turn < last ? setTurn(turn + 1) : reset())}
					>
						{turn < last ? "Next turn" : "Start over"}
					</button>
					<fieldset className="tc-plates tc-plates--speed">
						<legend className="sr-only">Prompt speed</legend>
						{SPEEDS.map((s) => (
							<button
								key={s.speed}
								type="button"
								className="tc-plate"
								aria-pressed={speed === s.speed}
								onClick={() => setSpeed(s.speed)}
							>
								{s.label}
							</button>
						))}
					</fieldset>
					<p className="tc-caption">
						The chat is made up. The rule, its prices and each server’s prompt
						speed are the router’s own.
					</p>
				</div>
			</div>

			<div className="tc-read tt-right">
				<div className="tc-read__inner tt-read">
					<div className="tt-head">
						<p className="tc-eyebrow">
							Turn {turn + 1} · {tokens(step.chars)} tokens
							<span className="tt-says"> · {TURNS[turn].says}</span>
						</p>
						<p className="tt-verdict">{verdict(step, speed)}</p>
					</div>
					<div className="tt-sheet">
						<Price step={step} />
						<ul className="tc-legend tt-legend">
							<li>
								<span className="tt-key" data-action="warm" />
								Still in memory
							</li>
							<li>
								<span className="tt-key" data-action="recompute" />
								Read again
							</li>
							<li>
								<span className="tt-key" data-action="home" />
								Loaded from its bucket
							</li>
							<li>
								<span className="tt-key" data-action="peer" />
								Fetched across clouds
							</li>
						</ul>
						<div className="tt-tally">
							<p className="tc-eyebrow">The real router, read {TALLY.readOn}</p>
							<dl className="tt-tally__grid">
								<div>
									<dt>Chats in a day</dt>
									<dd>{TALLY.priced}</dd>
								</div>
								<div>
									<dt>Still in memory</dt>
									<dd>{TALLY.warm}</dd>
								</div>
								<div>
									<dt>Read again</dt>
									<dd>
										{TALLY.recompute}
										<span className="tt-tally__note">
											{" "}
											{TALLY.recomputeOnGoogle} on Google Cloud
										</span>
									</dd>
								</div>
								<div>
									<dt>Memory moved</dt>
									<dd>
										{TALLY.home + TALLY.peer}
										<span className="tt-tally__note">
											{" "}
											${TALLY.egress} egress
										</span>
									</dd>
								</div>
							</dl>
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
