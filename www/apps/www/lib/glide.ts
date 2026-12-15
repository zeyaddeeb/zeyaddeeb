export type Tops = Map<HTMLElement, number>;

const running = new WeakMap<HTMLElement, Animation>();

export function topsOf(elements: Iterable<HTMLElement>): Tops {
	return new Map(
		Array.from(elements, (el) => [el, el.getBoundingClientRect().top]),
	);
}

export function glide(before: Tops, options: KeyframeAnimationOptions) {
	const moves: [HTMLElement, number][] = [];

	for (const el of before.keys()) running.get(el)?.cancel();

	for (const [el, top] of before) {
		const by = top - el.getBoundingClientRect().top;

		if (el.isConnected && Math.abs(by) >= 0.5) moves.push([el, by]);
	}

	for (const [el, by] of moves)
		running.set(
			el,
			el.animate(
				[{ transform: `translateY(${by}px)` }, { transform: "none" }],
				options,
			),
		);
}

export function after(start: HTMLElement) {
	const found: HTMLElement[] = [];

	for (
		let el: HTMLElement | null = start;
		el && el !== document.body;
		el = el.parentElement
	)
		for (let next = el.nextElementSibling; next; next = next.nextElementSibling)
			if (next instanceof HTMLElement) found.push(next);

	return found;
}
