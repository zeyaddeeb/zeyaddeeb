export function pageSlice<T>(items: T[], page: number, size: number): T[] {
	const end = items.length - (page - 1) * size;

	return items.slice(Math.max(0, end - size), Math.max(0, end));
}

export function pagesOf(count: number, size: number): number {
	return Math.max(1, Math.ceil(count / size));
}
