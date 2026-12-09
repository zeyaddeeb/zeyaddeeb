import { memo } from "react";
import { ACTIONS, type Quote, RULE } from "./rule";
import { BUCKET, CLOUD, cents, OPTION, seconds } from "./say";
import type { Step } from "./walk";

function Bar({ quote, scale }: { quote: Quote; scale: number }) {
	const best = quote.best;
	const read = best.seconds - best.moving;
	const parts = [
		{ key: "line", dollars: quote.wait * RULE.waitPrice },
		{ key: "moving", dollars: best.moving * RULE.waitPrice },
		{ key: "read", dollars: read * RULE.waitPrice },
		{ key: "egress", dollars: best.egress },
	];

	let start = 0;
	const cuts = parts.map((p) => {
		const from = start;
		start += p.dollars / scale;
		return { ...p, from, to: start };
	});

	return (
		<span className="tt-bar" aria-hidden="true">
			{cuts.map((p) => (
				<span
					key={p.key}
					className={`tt-bar__part tt-bar__part--${p.key}`}
					style={{
						clipPath: `inset(0 ${(100 - p.to * 100).toFixed(3)}% 0 ${(p.from * 100).toFixed(3)}%)`,
					}}
				/>
			))}
		</span>
	);
}

function where(quote: Quote, action: (typeof ACTIONS)[number]) {
	if (action === "home") return BUCKET[quote.site];
	if (action === "peer") {
		const from = quote.site === "aws" ? "gcp" : "aws";
		return BUCKET[from];
	}
	return null;
}

const Block = memo(function Block({
	quote,
	chosen,
	scale,
}: {
	quote: Quote;
	chosen: boolean;
	scale: number;
}) {
	return (
		<section className="tt-quote" data-chosen={chosen || undefined}>
			<h3 className="tt-quote__head">
				<span className="tt-quote__name">{CLOUD[quote.site]}</span>
				<span className="tt-quote__total">
					{cents(quote.dollars)}
					<span className="tt-quote__seconds">
						{" "}
						· {seconds(quote.dollars / RULE.waitPrice)}
					</span>
				</span>
			</h3>
			<Bar quote={quote} scale={scale} />
			<ul className="tt-options">
				<li
					className="tt-option tt-option--line"
					data-none={quote.wait === 0 || undefined}
				>
					<span className="tt-option__name">Wait for a slot</span>
					<span className="tt-option__time">
						{quote.wait > 0 ? seconds(quote.wait) : "No line"}
					</span>
					<span className="tt-option__price">
						{quote.wait > 0 ? cents(quote.wait * RULE.waitPrice) : ""}
					</span>
				</li>
				{ACTIONS.map((action) => {
					const option = quote.options[action];
					const place = where(quote, action);
					return (
						<li
							key={action}
							className="tt-option"
							data-best={quote.best.action === action || undefined}
							data-none={!option || undefined}
						>
							<span className="tt-option__name">
								{OPTION[action]}
								{place && <span className="tt-option__where"> {place}</span>}
								{option && option.egress > 0 && (
									<span className="tt-option__egress">
										{" "}
										{cents(option.egress)} egress
									</span>
								)}
							</span>
							<span className="tt-option__time">
								{option ? seconds(option.seconds) : "Not there"}
							</span>
							<span className="tt-option__price">
								{option ? cents(option.dollars) : ""}
							</span>
						</li>
					);
				})}
			</ul>
		</section>
	);
});

export function Price({ step }: { step: Step }) {
	const scale = Math.max(...step.quotes.map((q) => q.dollars));
	return (
		<div className="tt-price">
			{step.quotes.map((quote) => (
				<Block
					key={quote.site}
					quote={quote}
					chosen={quote === step.chosen}
					scale={scale}
				/>
			))}
		</div>
	);
}
