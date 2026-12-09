import {
	type Action,
	CHARS_PER_TOKEN,
	type Option,
	type Quote,
	RULE,
	type SiteId,
	stateSize,
} from "./rule";
import { type Speed, type Step, sitesFor } from "./walk";

export const CLOUD: Record<SiteId, string> = {
	aws: "AWS",
	gcp: "Google Cloud",
};

export const BUCKET: Record<SiteId, string> = {
	aws: "S3",
	gcp: "Cloud Storage",
};

export const OPTION: Record<Action, string> = {
	warm: "Still in memory",
	home: "Load from",
	peer: "Fetch from",
	recompute: "Read it all again",
};

export const KNOT: Record<Action, string> = {
	warm: "still in memory",
	home: "loaded from its own bucket",
	peer: "fetched from the other cloud",
	recompute: "read all again",
};

export const tokens = (chars: number) =>
	Math.round(chars / CHARS_PER_TOKEN).toLocaleString("en-US");

export function seconds(s: number) {
	if (s < 10) return `${s.toFixed(1)} s`;
	if (s < 90) return `${Math.round(s)} s`;
	const m = s / 60;
	return `${Number.isInteger(m) ? m : m.toFixed(1)} min`;
}

export function cents(dollars: number) {
	const c = dollars * 100;
	if (c === 0) return "0¢";
	if (c < 1) return `${c.toFixed(2)}¢`;
	return `${c.toFixed(1)}¢`;
}

export const megabytes = (chars: number) =>
	`${Math.round(stateSize(chars) / 1e6).toLocaleString("en-US")} MB`;

export function line(s: number) {
	if (s === 0) return "No line";
	return s < 60 ? `${s} s` : `${s / 60} min`;
}

function does(option: Option, site: SiteId, total: number) {
	const fresh = tokens(total - option.chars);
	const time = seconds(option.seconds);
	switch (option.action) {
		case "warm":
			return `still holds it in memory and reads only the ${fresh} new tokens: ${time}.`;
		case "home":
			return `loads the ${megabytes(option.chars)} it saved in ${BUCKET[site]} and reads the ${fresh} new tokens: ${time}.`;
		case "peer":
			return `fetches its ${megabytes(option.chars)} memory from ${BUCKET[option.from ?? site]}, ${cents(option.egress)} of egress, and reads the ${fresh} new tokens: ${time}.`;
		default:
			return `reads all ${tokens(total)} tokens: ${time}.`;
	}
}

function lost(other: Quote, chosen: Quote, total: number) {
	const name = CLOUD[other.site];
	if (other.wait > 0 && other.wait >= other.best.seconds) {
		return `${name} has a ${line(other.wait)} line.`;
	}
	if (other.best.action === "peer") {
		return `${name} would have to fetch its memory for ${cents(other.best.egress)} of egress, which the router counts as ${seconds(other.best.egress / RULE.waitPrice)} of waiting.`;
	}
	if (other.best.action === "recompute" && chosen.best.action !== "recompute") {
		return `${name} would read all ${tokens(total)} tokens again: ${seconds(other.best.seconds + other.wait)}.`;
	}
	return `${name} would take ${seconds(other.best.seconds + other.wait)}.`;
}

export function verdict(step: Step, speed: Speed) {
	const chosen = step.chosen;
	const other = step.quotes.find((q) => q !== chosen) as Quote;
	const name = CLOUD[chosen.site];
	const wait =
		chosen.wait > 0 ? `After a ${line(chosen.wait)} line, the ` : "The ";
	const action = `${wait}${name} server ${does(chosen.best, chosen.site, step.chars)}`;

	if (step.index === 0) {
		const sites = sitesFor(speed);
		if (other.dollars === chosen.dollars) {
			return `A new chat, saved nowhere yet. Both servers read ${sites.aws.speed} tokens a second, so it is a tie; ${action}`;
		}
		return `A new chat, saved nowhere yet. ${name} reads prompts faster, ${sites[chosen.site].speed} tokens a second against ${sites[other.site].speed}. ${action}`;
	}

	return `${lost(other, chosen, step.chars)} ${action}`;
}
