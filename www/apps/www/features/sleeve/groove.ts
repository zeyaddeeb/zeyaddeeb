import { unshade } from "./fold";
import { RATE } from "./groove-data";

export const GROOVE = "/no-sleeve/groove.flac";
export const STOPS = "/no-sleeve/stops.json";

export interface Groove {
	raw: Float32Array<ArrayBuffer>;
	clean: Float32Array;
}

export async function loadGroove(signal: AbortSignal): Promise<Groove> {
	const reply = await fetch(GROOVE, { signal });

	if (!reply.ok) throw new Error(`Groove: ${reply.status}`);

	const context = new OfflineAudioContext(1, 1, RATE);
	const audio = await context.decodeAudioData(await reply.arrayBuffer());
	const raw = new Float32Array(audio.getChannelData(0));

	return { raw, clean: unshade(raw) };
}
