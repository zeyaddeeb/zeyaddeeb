import {
	BOLTS,
	type BoltId,
	Drafter,
	type LaidBolt,
	lay,
	perSecond,
	threadCount,
	unpack,
} from "./cloth";
import { CLOTHS, COSTS, RECORDED_AT } from "./cloth-data";
import type { RequestId } from "./requests";

export { COSTS };

export const RECORDED_ON = new Date(
	`${RECORDED_AT}T12:00:00Z`,
).toLocaleDateString("en-US", {
	month: "long",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC",
});

const laid = new Map(
	CLOTHS.map((cloth) => [
		cloth.id,
		Object.fromEntries(
			BOLTS.map((b) => [b.id, lay(b.id, unpack(cloth, b.id, COSTS.one))]),
		) as Record<BoltId, LaidBolt>,
	]),
);

export const boltOf = (request: RequestId, bolt: BoltId) => {
	const found = laid.get(request)?.[bolt];
	if (!found) throw new Error(`${request} ${bolt}: no data`);
	return found;
};

export const clothOf = (request: RequestId) => {
	const found = CLOTHS.find((c) => c.id === request);
	if (!found) throw new Error(`${request}: no data`);
	return found;
};

export const secondsOf = (request: RequestId, bolt: BoltId) =>
	(clothOf(request).promptMs + boltOf(request, bolt).total) / 1000;

export const keptShare = (request: RequestId, bolt: BoltId = "head") => {
	const b = boltOf(request, bolt);
	const head = b.picks.filter((p) => p.drafter === Drafter.Head);
	const kept = head.reduce((s, p) => s + p.kept, 0);
	const guessed = head.reduce((s, p) => s + p.kept + p.thrown, 0);
	return guessed ? kept / guessed : 0;
};

export const copies = (request: RequestId, bolt: BoltId) =>
	boltOf(request, bolt).picks.filter((p) => p.drafter === Drafter.Copier);

export const copied = (request: RequestId, bolt: BoltId) =>
	copies(request, bolt).reduce((s, p) => s + p.kept, 0);

export const threeGuess = (request: RequestId) => {
	const passes = boltOf(request, "head").picks.filter(
		(p) => p.drafter === Drafter.Head && p.kept + p.thrown === 3,
	);
	return [0, 1, 2, 3].map((k) => passes.filter((p) => p.kept === k).length);
};

export const speedup = (request: RequestId) =>
	secondsOf(request, "off") / secondsOf(request, "both");

export const perPass = (request: RequestId, bolt: BoltId) =>
	threadCount(boltOf(request, bolt));

export const tokensPerSecond = (request: RequestId, bolt: BoltId) =>
	perSecond(boltOf(request, bolt));

export const checkGap = () =>
	Math.max(
		...CLOTHS.map((c) =>
			Math.abs(c.check.seconds - boltOf(c.id, "both").total / 1000),
		),
	);

export const percent = (share: number) => `${Math.round(share * 100)}%`;

export const oneDecimal = (n: number) => n.toFixed(1);

export const extraTokens = (request: RequestId) =>
	boltOf(request, "head").tokens - boltOf(request, "both").tokens;
