import { memo } from "react";
import { SITE_IDS, type SiteId } from "./rule";
import { BUCKET, CLOUD, cents, line, tokens } from "./say";
import type { Step } from "./walk";

const X: Record<SiteId, number> = { aws: 26, gcp: 74 };
const BUCKET_X: Record<SiteId, number> = { aws: 10, gcp: 90 };

const Y = {
	door: 18,
	brain: 38,
	cross: 50,
	server: 60,
	bucket: 88,
	under: 96,
};

const APP_X = 8;

function routeTo(site: SiteId) {
	const head = `M${APP_X} ${Y.door}H${X.aws}V${Y.brain}`;
	if (site === "aws") return `${head}V${Y.server}`;
	return `${head}V${Y.cross}H${X.gcp}V${Y.server}`;
}

const SIDE: Record<SiteId, number> = { aws: 42, gcp: 58 };

function memoryTo(site: SiteId, from: SiteId) {
	if (site === from) {
		return `M${BUCKET_X[site]} ${Y.bucket}V${Y.server}H${X[site]}`;
	}
	return `M${BUCKET_X[from]} ${Y.bucket}V${Y.under}H${SIDE[site]}V${Y.server}H${X[site]}`;
}

const place = (x: number, y: number) => ({
	left: `${x}%`,
	top: `${y}%`,
});

interface MapProps {
	step: Step;
}

export const TripMap = memo(function TripMap({ step }: MapProps) {
	const { chosen, memory } = step;
	const best = chosen.best;
	const from =
		best.action === "home" || best.action === "peer"
			? (best.from ?? chosen.site)
			: null;

	return (
		<div className="tt-map" data-site={chosen.site}>
			{SITE_IDS.map((site) => (
				<div
					key={site}
					className="tt-cloud"
					data-site={site}
					style={{ left: site === "aws" ? "1%" : "53%" }}
				>
					<span className="tt-cloud__name">{CLOUD[site]}</span>
				</div>
			))}

			<span className="tt-band" aria-hidden="true">
				<span>Mesh-LLM</span>
				<span>over QUIC</span>
			</span>

			<svg
				className="tt-routes"
				viewBox="0 0 100 100"
				preserveAspectRatio="none"
				aria-hidden="true"
			>
				{from !== null && (
					<path
						key={`${step.index}-${from}-${chosen.site}`}
						className="tt-route tt-route--memory"
						data-peer={from !== chosen.site || undefined}
						d={memoryTo(chosen.site, from)}
					/>
				)}
				<path
					key={`${step.index}-${chosen.site}`}
					className="tt-route"
					d={routeTo(chosen.site)}
				/>
			</svg>

			<span className="tt-node tt-node--app" style={place(APP_X, Y.door)}>
				<span className="tt-node__shape" />
				<span className="tt-node__label">App</span>
			</span>

			{SITE_IDS.map((site) => {
				const wait = step.lines[site];
				const warm = memory.warm[site];
				const saved = memory.saved[site];
				const here = chosen.site === site;
				return (
					<div key={site} className="tt-site" data-site={site}>
						<span
							className="tt-node tt-node--door"
							data-on={site === "aws" || undefined}
							style={place(X[site], Y.door)}
						>
							<span className="tt-node__shape" />
							<span className="tt-node__label">agentgateway</span>
						</span>
						<span
							className="tt-node tt-node--brain"
							data-on={site === "aws" || undefined}
							style={place(X[site], Y.brain)}
						>
							<span className="tt-node__shape" />
							<span className="tt-node__label">llm-d</span>
						</span>
						<span
							className="tt-node tt-node--server"
							data-here={here || undefined}
							data-busy={wait > 0 || undefined}
							style={place(X[site], Y.server)}
						>
							<span className="tt-node__shape">
								<span className="tt-slots" aria-hidden="true">
									<span />
									<span />
									<span />
									<span />
								</span>
							</span>
							<span className="tt-node__label">Qwen3.5-4B · llama.cpp</span>
							<span className="tt-node__state">
								{wait > 0
									? `${line(wait)} line`
									: warm
										? `${tokens(warm)} tokens in memory`
										: "Free"}
							</span>
						</span>
						<span
							className="tt-node tt-node--bucket"
							data-saved={saved ? true : undefined}
							style={place(BUCKET_X[site], Y.bucket)}
						>
							<span className="tt-node__shape" />
							<span className="tt-node__label">{BUCKET[site]}</span>
							<span className="tt-node__state">
								{saved ? `${tokens(saved)} saved` : "Nothing saved"}
							</span>
						</span>
					</div>
				);
			})}

			{best.action === "peer" && (
				<span className="tt-egress" style={place(50, Y.under)}>
					{cents(best.egress)} egress
				</span>
			)}
		</div>
	);
});
