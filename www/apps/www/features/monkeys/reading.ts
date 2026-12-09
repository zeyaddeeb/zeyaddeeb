export interface LineView {
	state: number;
	read: number;
	print: number;
	step: "L" | "R" | "N";
	next: number;
	digits: string;
	figure: boolean;
}

export type Part = "start" | "state" | "read" | "print" | "step" | "next";

export interface Partial {
	part: Part;
	state: number;
	read: number;
	print: number;
	step: "L" | "R" | "N" | null;
	next: number;
	digits: string;
}

export interface Reading {
	digits: string;
	letters: string;
	lines: LineView[];
	partial: Partial | null;
	complete: boolean;
	machine: boolean;
	clash: [number, number] | null;
	allowed: string;
	error: number | null;
}

export const BLANK_READING: Reading = {
	digits: "",
	letters: "",
	lines: [],
	partial: null,
	complete: false,
	machine: false,
	clash: null,
	allowed: "3",
	error: null,
};

export function symbol(index: number) {
	if (index === 0) return "blank";
	if (index === 1) return "0";
	if (index === 2) return "1";
	return `S${index}`;
}
