export type BandKind = "tone" | "picture" | "voice";

export interface Band {
	kind: BandKind;
	start: number;
	end: number;
	anchor: number;
	fold: number;
	low: number;
	high: number;
}

export const RATE = 48000;
export const LENGTH = 2474971;
export const TAU = 0.0015;
export const LEAK = 0.02;
export const TICKS_BEFORE = 12;

export const bands: Band[] = [
	{
		kind: "tone",
		start: 353248,
		end: 559648,
		anchor: 456448.0,
		fold: 40.1674,
		low: -0.1039,
		high: 0.1034,
	},
	{
		kind: "picture",
		start: 559648,
		end: 827435,
		anchor: 692771.0424,
		fold: 399.6758,
		low: -0.077,
		high: 0.0724,
	},
	{
		kind: "picture",
		start: 827435,
		end: 1119272,
		anchor: 982232.7982,
		fold: 399.6344,
		low: -0.0841,
		high: 0.0615,
	},
	{
		kind: "picture",
		start: 1119272,
		end: 1402027,
		anchor: 1276176.9239,
		fold: 399.6135,
		low: -0.0778,
		high: 0.0663,
	},
	{
		kind: "picture",
		start: 1402027,
		end: 1687637,
		anchor: 1560194.463,
		fold: 399.5949,
		low: -0.0834,
		high: 0.0785,
	},
	{
		kind: "picture",
		start: 1687637,
		end: 1968341,
		anchor: 1840899.2099,
		fold: 399.5745,
		low: -0.0829,
		high: 0.0794,
	},
	{
		kind: "picture",
		start: 1968341,
		end: 2246239,
		anchor: 2121204.9788,
		fold: 399.5413,
		low: -0.0788,
		high: 0.0787,
	},
	{
		kind: "voice",
		start: 2270239,
		end: 2474971,
		anchor: 2372605.0,
		fold: 177.0,
		low: 0.0094,
		high: 0.4959,
	},
];

export const FACTS = {
	frames: 156,
	stops: 155,
	compared: 106,
	ownMs: 4.4,
	otherMs: 0.037,
	waitMean: 0.71,
	waitSpread: 0.115,
	waitMin: 0.37,
	waitMax: 1.02,
	driftPercent: 0.09,
	driftMatch: 0.98,
	pairMs: 16.64,
};
