import { LifeArrow, SourceLink } from "@zeyaddeeb/ui";
import { JsonLd } from "@zeyaddeeb/ui/json-ld";
import { creativeWorkSchema } from "@zeyaddeeb/ui/seo";
import Link from "next/link";
import type { ReactNode } from "react";
import { MobileDetails } from "@/components/mobile-details";
import { SeriesPips } from "@/components/series-pips";
import "./frame.css";
import "./notes.css";
import {
	getExperiment,
	neighbors,
	number,
	secrets,
	seriesOf,
} from "@/features/catalog/catalog";
import { experimentListingHref } from "@/features/catalog/experiment-listing";
import { NumberPlate } from "@/features/kit/number-plate";
import { NextNav } from "./next-nav";

interface ExperimentFrameProps {
	id: string;
	intro?: ReactNode;
	status?: ReactNode;
	controls?: ReactNode;
	children: ReactNode;
	aside?: ReactNode;
}

export function ExperimentFrame({
	id,
	intro,
	status,
	controls,
	children,
	aside,
}: ExperimentFrameProps) {
	const experiment = getExperiment(id);
	const nav = neighbors(id);
	const series = seriesOf(experiment);
	const isSecret = secrets.some((s) => s.id === id);

	return (
		<main className="frame" data-accent={experiment.number % 3}>
			{!isSecret ? (
				<JsonLd
					data={creativeWorkSchema({
						path: experiment.href,
						name: experiment.title,
						description: experiment.line,
						keywords: experiment.stack,
					})}
				/>
			) : null}
			<div className="frame__view">
				<header className="frame__head container">
					<NumberPlate
						n={experiment.number}
						href={experiment.href}
						className="frame__number"
					/>
					<p className="eyebrow frame__trail">
						<Link href="/experiments" className="link-underline">
							Experiments
						</Link>{" "}
						<span className="frame__trail-number">
							<span aria-hidden="true">/</span> {number(experiment.number)}
						</span>
					</p>
					{series ? (
						<Link
							href={experimentListingHref({ search: series.title })}
							className="eyebrow frame__series"
						>
							<span className="frame__series-name">{series.title}</span>
							<SeriesPips
								part={series.part}
								parts={series.parts.length}
								label={`part ${series.part} of ${series.parts.length}`}
							/>
						</Link>
					) : null}
					<h1 className="frame__title" data-kit={`title:${experiment.href}`}>
						{experiment.title}
					</h1>
					<MobileDetails label="About this experiment">
						<p className="frame__intro">{intro ?? experiment.line}</p>
						<p className="eyebrow frame__stack">
							<span>{experiment.stack.join(" · ")}</span>
							<SourceLink>View source</SourceLink>
						</p>
					</MobileDetails>
				</header>

				{status || controls ? (
					<div className="frame__bar">
						<div className="eyebrow frame__status">{status}</div>
						<div className="frame__controls">{controls}</div>
					</div>
				) : null}

				<section
					className="charcoal text-paper frame__stage"
					data-kit="slab"
					aria-label={experiment.title}
				>
					{children}
				</section>

				{aside ? (
					<a href="#notes" className="frame__more">
						Notes on how it works{" "}
						<span aria-hidden="true">
							<LifeArrow direction="down" />
						</span>
					</a>
				) : null}
			</div>

			{aside ? (
				<section id="notes" className="frame__notes container">
					<h2 className="eyebrow frame__notes-label">Notes</h2>
					<div className="frame__notes-body">{aside}</div>
				</section>
			) : null}

			{nav ? <NextNav prev={nav.prev} next={nav.next} /> : null}
		</main>
	);
}
