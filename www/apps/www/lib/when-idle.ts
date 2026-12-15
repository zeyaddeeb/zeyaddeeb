const PATIENCE = 2000;

export function whenIdle(run: () => void) {
	if (typeof window.requestIdleCallback === "function") {
		const id = window.requestIdleCallback(run, { timeout: PATIENCE });

		return () => window.cancelIdleCallback(id);
	}

	const id = window.setTimeout(run, 200);

	return () => window.clearTimeout(id);
}
