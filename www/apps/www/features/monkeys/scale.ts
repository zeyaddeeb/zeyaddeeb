export interface Band {
	length: number;
	first: number;
	last: number;
}

export function bands(
	lengths: readonly { length: number; satisfactory: string; rows: string }[],
	upTo: number,
): Band[] {
	const out: Band[] = [];
	let before = 0;

	for (const l of lengths) {
		if (l.length > upTo) break;
		const rows = Number(l.rows);
		if (Number(l.satisfactory) > 0) {
			out.push({ length: l.length, first: before + 1, last: rows });
		}
		before = rows;
	}

	return out;
}

export function rowAt(position: number, total: number) {
	const p = Math.min(1, Math.max(0, position));
	return Math.min(total, Math.max(1, Math.round(total ** p)));
}

export function positionOf(row: number, total: number) {
	if (total <= 1) return 0;
	return Math.log(Math.min(total, Math.max(1, row))) / Math.log(total);
}

export function bandOf(row: number, all: readonly Band[]) {
	return all.find((b) => row >= b.first && row <= b.last) ?? null;
}

export function clampRow(row: number, total: number) {
	return Math.min(total, Math.max(1, Math.round(row)));
}
