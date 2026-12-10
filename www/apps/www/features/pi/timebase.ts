const STEPS = [1, 0.5, 0.2] as const;

export const TIMEBASES: number[] = Array.from({ length: 30 }, (_, i) => {
	const decade = Math.floor(i / 3);
	const value = STEPS[i % 3] * 10 ** -decade;

	return Number(value.toPrecision(3));
});

export const DIVISIONS = 10;

export const index = (perDivision: number) => {
	let best = 0;

	for (let i = 0; i < TIMEBASES.length; i++)
		if (
			Math.abs(Math.log(TIMEBASES[i] / perDivision)) <
			Math.abs(Math.log(TIMEBASES[best] / perDivision))
		)
			best = i;

	return best;
};

const UNITS = [
	{ scale: 1, short: "s", long: "second" },
	{ scale: 1e-3, short: "ms", long: "millisecond" },
	{ scale: 1e-6, short: "µs", long: "microsecond" },
	{ scale: 1e-9, short: "ns", long: "nanosecond" },
	{ scale: 1e-12, short: "ps", long: "picosecond" },
] as const;

function unitFor(seconds: number) {
	const size = Math.abs(seconds);

	for (const unit of UNITS) if (size >= unit.scale * 0.9995) return unit;

	return UNITS[UNITS.length - 1];
}

export function duration(seconds: number, digits = 3) {
	if (seconds === 0) return "0 s";

	const unit = unitFor(seconds);
	const value = seconds / unit.scale;
	const text = Number(value.toPrecision(digits)).toLocaleString("en-US", {
		maximumFractionDigits: 3,
	});

	return `${text} ${unit.short}`;
}

export function spoken(perDivision: number) {
	const unit = unitFor(perDivision);
	const value = Number((perDivision / unit.scale).toPrecision(3));

	return `${value} ${unit.long}${value === 1 ? "" : "s"} per division`;
}

export const label = (perDivision: number) => `${duration(perDivision)}/div`;

export function clockReading(seconds: number) {
	const whole = Math.floor(seconds);
	const nanos = Math.round((seconds - whole) * 1e9);
	const digits = String(nanos).padStart(9, "0");

	return `${whole}.${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)} s`;
}

export function slowdown(perDivision: number) {
	return 1 / perDivision;
}
