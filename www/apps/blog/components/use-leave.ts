import { type RefObject, useEffect, useEffectEvent } from "react";

export function useLeave(
	active: boolean,
	root: RefObject<HTMLElement | null>,
	onLeave: () => void,
) {
	const check = useEffectEvent((event: Event) => {
		if (event.target instanceof Node && !root.current?.contains(event.target))
			onLeave();
	});

	useEffect(() => {
		if (!active) return;

		document.addEventListener("pointerdown", check);
		document.addEventListener("focusin", check);

		return () => {
			document.removeEventListener("pointerdown", check);
			document.removeEventListener("focusin", check);
		};
	}, [active]);
}
