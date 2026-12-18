export interface Hsl {
	h: number;
	s: number;
	l: number;
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function toHsl(text: string): Hsl | null {
	const hex = text.trim();

	if (!HEX.test(hex)) return null;

	const digits =
		hex.length === 4
			? [...hex.slice(1)].map((digit) => digit + digit).join("")
			: hex.slice(1);
	const packed = Number.parseInt(digits, 16);
	const r = ((packed >> 16) & 255) / 255;
	const g = ((packed >> 8) & 255) / 255;
	const b = (packed & 255) / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const span = max - min;
	const l = (max + min) / 2;

	if (span === 0) return { h: 0, s: 0, l: l * 100 };

	const turn =
		max === r
			? (g - b) / span
			: max === g
				? (b - r) / span + 2
				: (r - g) / span + 4;

	return {
		h: (turn * 60 + 360) % 360,
		s: (span / (1 - Math.abs(2 * l - 1))) * 100,
		l: l * 100,
	};
}

export function toHex({ h, s, l }: Hsl): string {
	const light = l / 100;
	const reach = (s / 100) * Math.min(light, 1 - light);

	const channel = (offset: number) => {
		const k = (offset + h / 30) % 12;
		const level = light - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1));

		return Math.round(level * 255)
			.toString(16)
			.padStart(2, "0");
	};

	return `#${channel(0)}${channel(8)}${channel(4)}`;
}
