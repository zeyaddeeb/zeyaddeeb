"use client";

import {
	type PublicView,
	publicView,
	SHOWCASE_PAGE,
	type Status,
} from "@zeyaddeeb/understudy";
import { useEffect, useRef, useState } from "react";
import { type Page, pageOf } from "./script";

export const PUBLIC_VIEW = "/blog/api/understudy/public";

export async function readView(
	page: number,
	signal: AbortSignal,
): Promise<PublicView | null> {
	try {
		const response = await fetch(`${PUBLIC_VIEW}?page=${page}`, { signal });

		if (!response.ok) return null;

		const parsed = publicView.safeParse(await response.json());

		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

export interface Shelf {
	page: number;
	pages: number;
	total: number;
	leaves: Page[];
	history: Page[];
}

export function shelfOf(view: PublicView): Shelf {
	const { items, page, pages, total } = view.showcase;

	return {
		page,
		pages,
		total,
		leaves: items.map(pageOf).reverse(),
		history: (view.history ?? []).map(pageOf),
	};
}

export function cueNumber(shelf: Shelf, index: number): number {
	return (
		shelf.total -
		((shelf.page - 1) * SHOWCASE_PAGE + (shelf.leaves.length - 1 - index))
	);
}

export type Phase = "loading" | "ready" | "unreachable";

export interface Book {
	phase: Phase;
	status: Status | null;
	shelf: Shelf | null;
	index: number;
	direction: number;
	turning: boolean;
	missed: boolean;
	pick: (index: number) => void;
	turn: (toward: "earlier" | "later") => void;
}

const signalFor = (controller: AbortController) =>
	AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);

export function useBook(): Book {
	const [phase, setPhase] = useState<Phase>("loading");
	const [status, setStatus] = useState<Status | null>(null);
	const [shelf, setShelf] = useState<Shelf | null>(null);
	const [index, setIndex] = useState(0);
	const [direction, setDirection] = useState(1);
	const [turning, setTurning] = useState(false);
	const [missed, setMissed] = useState(false);
	const inFlight = useRef<AbortController | null>(null);

	useEffect(() => {
		let live = true;
		const controller = new AbortController();

		readView(1, signalFor(controller)).then((view) => {
			if (!live) return;

			if (!view) {
				setPhase("unreachable");
				return;
			}

			const next = shelfOf(view);

			setStatus(view.status);
			setShelf(next);
			setIndex(Math.max(next.leaves.length - 1, 0));
			setPhase("ready");
		});

		return () => {
			live = false;
			controller.abort();
			inFlight.current?.abort();
			inFlight.current = null;
		};
	}, []);

	const pick = (next: number) => {
		if (!shelf || next === index || next < 0 || next >= shelf.leaves.length)
			return;

		setDirection(next > index ? 1 : -1);
		setIndex(next);
	};

	const turn = (toward: "earlier" | "later") => {
		if (!shelf || turning) return;

		const target = toward === "earlier" ? shelf.page + 1 : shelf.page - 1;

		if (target < 1 || target > shelf.pages) return;

		const controller = new AbortController();

		inFlight.current?.abort();
		inFlight.current = controller;
		setTurning(true);

		readView(target, signalFor(controller)).then((view) => {
			if (inFlight.current !== controller) return;

			inFlight.current = null;
			setTurning(false);

			if (!view) {
				setMissed(true);
				return;
			}

			const next = shelfOf(view);

			setMissed(false);
			setStatus(view.status);
			setShelf(next);
			setDirection(toward === "earlier" ? -1 : 1);
			setIndex(toward === "earlier" ? Math.max(next.leaves.length - 1, 0) : 0);
		});
	};

	return {
		phase,
		status,
		shelf,
		index,
		direction,
		turning,
		missed,
		pick,
		turn,
	};
}
