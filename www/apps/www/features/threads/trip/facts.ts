import {
	CHARS_PER_TOKEN,
	type Memory,
	price,
	RULE,
	SITES,
	type SiteId,
	stateSize,
} from "./rule";
import { PLAIN_SPEED, type Speed, sitesFor } from "./walk";

const LIMIT = 200_000;

function firstWin(
	site: SiteId,
	memory: (chars: number) => Memory,
	action: "home" | "peer",
	speed: Speed,
) {
	const sites = sitesFor(speed);
	for (let tokens = 1000; tokens <= LIMIT; tokens += 100) {
		const chars = tokens * CHARS_PER_TOKEN;
		const total = chars + 400 * CHARS_PER_TOKEN;
		if (price(total, site, memory(chars), sites).best.action === action) {
			return tokens;
		}
	}
	return null;
}

export const homeFrom = (site: SiteId, speed: Speed = "amx") =>
	firstWin(
		site,
		(chars) => ({ warm: {}, saved: { [site]: chars } }),
		"home",
		speed,
	);

export const peerFrom = (site: SiteId, speed: Speed = "amx") => {
	const other: SiteId = site === "aws" ? "gcp" : "aws";
	return firstWin(
		site,
		(chars) => ({ warm: {}, saved: { [other]: chars } }),
		"peer",
		speed,
	);
};

export const egressPerToken = (site: SiteId) =>
	(RULE.tokenBytes / 1e9) * SITES[site].egress;

export const readPerToken = (site: SiteId, speed: Speed = "amx") =>
	RULE.waitPrice / sitesFor(speed)[site].speed;

export const fixedMegabytes = Math.round(stateSize(0) / 1e6);

export const kilobytesPerToken = Math.round(RULE.tokenBytes / 1000);

export const perHour = RULE.waitPrice * 3600;

export { PLAIN_SPEED };

export const micro = (dollars: number) => (dollars * 1e6).toFixed(1);
