import { LifeArrow } from "@zeyaddeeb/ui";
import Link from "next/link";
import type { Experiment } from "@/features/catalog/catalog";
import { NumberPlate } from "@/features/kit/number-plate";
import "./next-nav.css";

function Side({
	experiment,
	direction,
}: {
	experiment: Experiment;
	direction: "left" | "right";
}) {
	const { href, number, title } = experiment;

	return (
		<Link
			href={href}
			className="next-nav__link"
			data-side={direction}
			data-accent={number % 3}
		>
			<NumberPlate n={number} href={href} />
			<span className="next-nav__title" data-kit={`title:${href}`}>
				{title}
			</span>
			<span className="next-nav__arrow" aria-hidden="true">
				<LifeArrow direction={direction} seed={number} />
			</span>
		</Link>
	);
}

export function NextNav({
	prev,
	next,
}: {
	prev: Experiment;
	next: Experiment;
}) {
	return (
		<nav aria-label="Next experiment" className="next-nav container">
			<Side experiment={prev} direction="left" />
			<Side experiment={next} direction="right" />
		</nav>
	);
}
