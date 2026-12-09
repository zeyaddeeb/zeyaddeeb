import { type BoltId, Drafter, type LaidPick } from "./cloth";

const ms = (n: number) => `${Math.round(n)} ms`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function say(bolt: BoltId, pick: LaidPick) {
	const took = ms(pick.end - pick.start);
	const tokens = plural(pick.tokens, "token");

	if (pick.start === pick.end) {
		return "The first token comes free with the prompt, from its last pass.";
	}
	if (pick.drafter === Drafter.None) {
		return bolt === "off"
			? `One pass, one token, ${took}.`
			: `Nothing to guess from, so one token in ${took}.`;
	}
	const guessed = pick.kept + pick.thrown;
	if (pick.drafter === Drafter.Head) {
		const held =
			pick.kept === guessed
				? `all ${guessed} held`
				: pick.kept === 0
					? "none held"
					: `${pick.kept} held`;
		return `The head guessed ${guessed}, ${held}: ${tokens} in ${took}.`;
	}
	if (pick.thrown === 0) {
		return `The copier offered ${guessed} tokens from earlier and all held: ${tokens} in ${took}.`;
	}
	return `The copier offered ${guessed}, ${pick.kept} held, so the rest were thrown back and the kept part replayed: ${tokens} in ${took}.`;
}

export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
