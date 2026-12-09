export const KEYS = [
	{ letter: "A", digit: "1" },
	{ letter: "C", digit: "2" },
	{ letter: "D", digit: "3" },
	{ letter: "L", digit: "4" },
	{ letter: "R", digit: "5" },
	{ letter: "N", digit: "6" },
	{ letter: ";", digit: "7" },
] as const;

export type Digit = (typeof KEYS)[number]["digit"];

const BY_TYPED = new Map<string, Digit>(
	KEYS.flatMap((k) => [
		[k.digit, k.digit] as const,
		[k.letter.toLowerCase(), k.digit] as const,
	]),
);

export function digitFor(key: string): Digit | null {
	return BY_TYPED.get(key.toLowerCase()) ?? null;
}

export const letterOf = (digit: string) =>
	KEYS.find((k) => k.digit === digit)?.letter ?? digit;

export const MAX_DIGITS = 160;

export function grouped(value: number | string) {
	const text = String(value);
	if (!/^\d+$/.test(text)) return text;
	return text.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
