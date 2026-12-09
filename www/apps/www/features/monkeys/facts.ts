import { CENSUS } from "./census-data";
import { LIST_DIGITS } from "./protocol";
import { bands } from "./scale";

const through = (length: number) =>
	Number(CENSUS.lengths.find((l) => l.length === length)?.rows ?? 0);

export const TOTAL = through(LIST_DIGITS);
export const BANDS = bands(CENSUS.lengths, LIST_DIGITS);
export const ALL_BANDS = bands(CENSUS.lengths, CENSUS.depth - 1);
export const TURING_ROW = Number(CENSUS.turing.row);
export const TURING_DIGITS = CENSUS.turing.dn;
export const WALL_DIGITS = CENSUS.wall.dn;
export const KNOWN_ROWS = Number(CENSUS.wall.known);
export const HYDRA_DIGITS = CENSUS.antihydra.dn;

export const PRESETS = [
	{ id: "turing", label: "Turing’s machine", digits: TURING_DIGITS },
	{ id: "wall", label: "The wall", digits: WALL_DIGITS },
	{ id: "hydra", label: "Antihydra", digits: HYDRA_DIGITS },
] as const;
