"use client";

import { LifeArrow } from "@zeyaddeeb/ui";

export function PanelPager({
	label,
	page,
	pages,
	what,
	onPage,
}: {
	label: string;
	page: number;
	pages: number;
	what: string;
	onPage: (page: number) => void;
}) {
	return (
		<nav className="ob-pager" aria-label={`${what}, pages`}>
			<button
				type="button"
				className="ob-pager__step"
				aria-label={`Earlier ${what}`}
				disabled={page >= pages}
				onClick={() => onPage(page + 1)}
			>
				<LifeArrow direction="left" seed={`${what}-earlier`} />
			</button>
			<span className="ob-pager__label" aria-live="polite">
				{label}
			</span>
			<button
				type="button"
				className="ob-pager__step"
				aria-label={`Later ${what}`}
				disabled={page <= 1}
				onClick={() => onPage(page - 1)}
			>
				<LifeArrow direction="right" seed={`${what}-later`} />
			</button>
		</nav>
	);
}
