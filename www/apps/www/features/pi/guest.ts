export type Frame = [file: number, line: number, fn: number];

export interface GuestCode {
	pc: number;
	word: number;
	text: string;
	function: number;
	frames: Frame[];
}

export interface GuestFile {
	path: string;
	text: string;
}

export interface GuestSymbol {
	name: string;
	address: number;
	size: number;
}

export interface Guest {
	target: string;
	base: number;
	entry: number;
	image: string;
	code: GuestCode[];
	functions: string[];
	symbols: GuestSymbol[];
	files: GuestFile[];
}
