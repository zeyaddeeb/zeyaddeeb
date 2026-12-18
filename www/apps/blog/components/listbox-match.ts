export function matchOption(
	labels: readonly string[],
	typed: string,
	from: number,
): number {
	const query = typed.toLowerCase();

	if (!query) return -1;

	const repeated = [...query].every((letter) => letter === query[0]);
	const prefix = repeated ? (query[0] ?? "") : query;
	const start = repeated ? from + 1 : from;

	for (let step = 0; step < labels.length; step++) {
		const index = (start + step) % labels.length;

		if (labels[index]?.toLowerCase().startsWith(prefix)) return index;
	}

	return -1;
}
