"use client";

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
	["day", 86_400_000],
	["hour", 3_600_000],
	["minute", 60_000],
];

const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export function ago(at: string, now = Date.now()): string {
	const elapsed = new Date(at).getTime() - now;

	for (const [unit, size] of UNITS)
		if (Math.abs(elapsed) >= size)
			return format.format(Math.round(elapsed / size), unit);

	return "just now";
}

export function Ago({ at }: { at: string }) {
	return (
		<time dateTime={at} title={at} suppressHydrationWarning>
			{ago(at)}
		</time>
	);
}
