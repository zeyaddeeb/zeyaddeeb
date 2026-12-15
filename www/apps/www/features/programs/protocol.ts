import type { Tally, Tile, Vote } from "./model";

export type Slot = 0 | 1;

export type Edit =
	{ op: "push"; value: number } | { op: "pop" } | { op: "clear" };

export interface Ghost {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface Picture {
	image: ImageBitmap;
	version: number;
	res: number;
	hasData: boolean;
	tiles: Tile[];
	leaders: Tile[];
	ghosts: Ghost[];
}

export interface Picked {
	tile: Tile;
	places: [Ghost, Ghost];
}

export interface Round {
	version: number;
	tally: Tally;
	guesses: (Vote | null)[];
}

export type ToWorker =
	| { type: "open"; palette: Uint32Array }
	| { type: "size"; slot: Slot; size: number; res: number }
	| { type: "edit"; edits: Edit[] }
	| { type: "pick"; id: number; slot: Slot; x: number; y: number };

export type FromWorker =
	| { type: "round"; round: Round; pictures: [Picture | null, Picture | null] }
	| { type: "picture"; slot: Slot; picture: Picture }
	| { type: "picked"; id: number; picked: Picked | null }
	| { type: "error" };
