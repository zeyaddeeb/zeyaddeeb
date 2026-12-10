import type { Guest, GuestCode } from "./guest";
import { GUEST } from "./guest-data";

export function imageBytes(guest: Guest = GUEST) {
	const bytes = new Uint8Array(guest.image.length / 2);

	for (let i = 0; i < bytes.length; i++)
		bytes[i] = Number.parseInt(guest.image.slice(2 * i, 2 * i + 2), 16);

	return bytes;
}

const FIRST = GUEST.code[0]?.pc ?? 0;

export function codeAt(pc: number): GuestCode | null {
	const index = (pc - FIRST) / 4;

	if (!Number.isInteger(index)) return null;

	return GUEST.code[index] ?? null;
}

export const FILE_LINES = GUEST.files.map((f) =>
	f.text.replace(/\n$/, "").split("\n"),
);

export const fileName = (index: number) =>
	GUEST.files[index]?.path.replace(/^src\//, "") ?? "";

export const functionName = (index: number) => GUEST.functions[index] ?? "";

export function place(code: GuestCode | null) {
	const top = code?.frames[0];

	if (!top) return null;

	return { file: top[0], line: top[1] };
}

export const SYMBOLS = [...GUEST.symbols].sort((a, b) => a.address - b.address);

export function symbolAt(address: number) {
	let found = null;

	for (const s of SYMBOLS) if (s.address <= address) found = s;

	return found;
}

export const IMAGE_END = GUEST.base + GUEST.image.length / 2;
