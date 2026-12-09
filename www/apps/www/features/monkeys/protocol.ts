export const LIST_DIGITS = 47;
export const SPAN = 11;
export const SLOTS = Array.from({ length: SPAN }, (_, i) => `slot-${i}`);

export type ProofKind = "cycle" | "shift" | "closed" | "stuck";

export interface RowView {
	row: string;
	digits: string;
	proof: ProofKind;
	cells: string;
}

export type Proof =
	| { kind: "stuck"; time: number; state: number; read: number }
	| { kind: "cycle"; start: number; period: number }
	| {
			kind: "shift";
			start: number;
			period: number;
			side: "L" | "R";
			width: number;
	  }
	| { kind: "closed"; width: number };

export interface Ran {
	verdict: "satisfactory" | "silent" | "stuck" | "unknown";
	proof: Proof | null;
	figures: string;
	prefix: string | null;
	block: string | null;
	below: string | null;
}

export type Judged = Ran | { verdict: "clash" | "malformed" };

export type ToWorker =
	| { type: "window"; id: number; first: number }
	| { type: "judge"; id: number; digits: string };

export type FromWorker =
	| { type: "ready"; rows: string }
	| { type: "window"; id: number; first: number; rows: RowView[] }
	| { type: "judge"; id: number; digits: string; judged: Judged }
	| { type: "error"; message: string };
