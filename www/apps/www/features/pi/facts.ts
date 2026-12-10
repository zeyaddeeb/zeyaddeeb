export const MODEL = {
	cpuHz: 2_400_000_000,
	counterHz: 54_000_000,
	rp1UartHz: 48_000_000,
	dramNs: 115,
	peripheralNs: 115,
	pcieLinkNs: 1000,
	pcieIssueNs: 25,
	rioPacingNs: 10,
	eventStreamCounts: 2 ** 16,
} as const;

export const REFEREES = {
	date: "2026-12-10",
	decode: {
		seed: 7,
		words: 60_000,
		matched: 58_291,
		disagree: 0,
		missing: 0,
		float: 129,
		later: 1_580,
	},
	native: {
		seed: 43,
		cases: 1_000_000,
		agree: 1_000_000,
		disagree: 0,
		mnemonics: 321,
	},
} as const;

export const GUEST_FACTS = {
	imageBytes: 601,
	instructions: 148,
	bootInstructions: 21,
	optLevel: 1,
	firstHalfMs: 500.605,
	nextHalfMs: 500.015,
	firstByteUs: 5.8,
	pollUs: 2,
} as const;

export const MEASURED = {
	dramNs: "111.6 to 117.9",
	l1Cycles: 4,
	pi5ToggleMHz: 20,
	pi4ToggleMHz: 131,
	rioMHz: 100,
	ratedToggleMHz: 50,
	bootToOsMs: 5885,
} as const;

export const ms = (n: number) => `${n.toLocaleString("en-US")} ms`;

export const thousands = (n: number) => n.toLocaleString("en-US");
