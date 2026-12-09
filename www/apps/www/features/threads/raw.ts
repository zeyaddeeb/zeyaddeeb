import type { RequestId } from "./requests";

export interface RawPass {
	at: number;
	ms: number;
	tokens: number[];
	pieces: string[];
	drafted: number;
	kept: number;
}

export interface RawRecording {
	request: RequestId | "probe";
	source: string;
	recordedAt: string;
	promptTokens: number;
	promptMs: number;
	tokens: number;
	others: { before: number | null; after: number | null };
	passes: RawPass[];
}
