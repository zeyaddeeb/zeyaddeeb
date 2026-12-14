import { DIGITS, GALAXY, type Snapshot, showsSky } from "./deck";
import { bands } from "./groove-data";

const SEEN: Record<number, string> = {
	1: "It stands up: a ring. It looks the same in a mirror.",
	2: "It stands up: a galaxy, and lines that meet at a point. Try looking up.",
	3: "It stands up: dots, dashes and signs in columns.",
	4: "It stands up: two rings, a wave and more signs.",
	5: "It stands up: one large ring and some tiny ones.",
	6: "It stands up: rings again, two with a line through them.",
};

export const bandName = (band: number) =>
	bands[band].kind === "tone"
		? "Tone"
		: bands[band].kind === "voice"
			? "Voice"
			: String(band);

function compared({ band, first, mirrored, inverted, sleeved }: Snapshot) {
	if (!inverted)
		return "The same galaxy, but the real sky is dark. Swap light and dark.";

	if (band === GALAXY) {
		if (mirrored)
			return "It matches the sky. So this must be the right way round.";

		if (first === "sky")
			return "Picture 1 already settled this, so picture 2 is the one that went in flipped.";

		return sleeved
			? "The sleeve has it right, and the galaxy is backward. Picture 2 went in flipped."
			: "The same galaxy, wrong way round. Its bright neighbor is on the other side.";
	}

	return mirrored
		? "The same galaxy, wrong way round. Flip left and right."
		: "It matches the sky. Now left, right, light and dark are settled for the rest.";
}

function upright(state: Snapshot) {
	const { band, first, looking, mirrored, misled } = state;

	if (looking && showsSky(state)) return compared(state);

	if (band === 1 && first === "sky")
		return "It stands up: the Andromeda galaxy. An alien can see it too. Look up.";

	if (mirrored && band >= DIGITS)
		return misled
			? "The sky agreed with this way round, yet the digits run backward. Picture 2 is the flipped one."
			: "It stands up, but the digits run backward. You can tell. An alien couldn’t.";

	return SEEN[band];
}

export function say(state: Snapshot) {
	const { band, bare, verdict } = state;

	if (bare && band !== 1) return "Nothing to unfold here yet.";

	switch (verdict) {
		case "upright":
			return upright(state);
		case "twice":
			return "Straight, but everything is here twice. Try half the length.";
		case "half":
			return "Straight, but cut in two. Try twice the length.";
		case "near":
			return "Nearly. Straighten the lean.";
		case "leaning":
			return bands[band].kind === "tone"
				? "A steady tone. It only ever makes bars."
				: "Something repeats. Those stripes are a picture, leaning.";
		case "bars":
			return "Level bars: one steady tone, no picture.";
		case "voice":
			return "This one never stands up. The stripes bend because a voice does.";
		default:
			return "It looks like noise. Keep changing the row length.";
	}
}

export function wrongs({ mirrored, inverted, speed }: Snapshot) {
	const list = [
		mirrored && "mirrored",
		!inverted && "in negative",
		speed !== 1 && (speed < 1 ? "at half speed" : "at double speed"),
	].filter((v) => typeof v === "string");

	if (list.length === 0)
		return "You had it right. The galaxy in picture 2 would have talked you out of it.";

	const all =
		list.length > 1
			? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`
			: list[0];
	const hint = mirrored
		? "The galaxy in picture 2 would have agreed."
		: !inverted
			? "The galaxy in picture 2 could have told you."
			: "Nothing in these pictures could have told you.";

	return `You had us ${all}. ${hint}`;
}
