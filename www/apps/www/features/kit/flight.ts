import {
	EASE,
	type Line,
	leaving,
	legOf,
	line,
	type Pose,
	plane,
	planeLeg,
	straight,
	swing,
	type Track,
} from "./pose";

export const MOVE = {
	duration: 560,
	easing: `cubic-bezier(${EASE.join(", ")})`,
};

const FADE = { duration: 240, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)" };
const ARRIVALS = new Set(["page-in", "dot-in", "arch-rise"]);
const OPEN = 760;
const TURN = 160;

interface Still {
	pose: Pose;
	color: string;
}

export interface Stills {
	pieces: Map<string, Pose>;
	titles: Map<string, Line>;
	slab: Still | null;
	rule: DOMRect | null;
}

const nameOf = (el: HTMLElement) => el.dataset.kit ?? "";

function currentLink() {
	return document.querySelector<HTMLElement>(
		'.site-header nav ul a[aria-current="page"]',
	);
}

function shown(el: HTMLElement) {
	if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
		return false;

	const { top, bottom, left, right, width, height } =
		el.getBoundingClientRect();

	return (
		width > 0 &&
		height > 0 &&
		bottom > 0 &&
		right > 0 &&
		top < window.innerHeight &&
		left < window.innerWidth
	);
}

const seen = () =>
	Array.from(document.querySelectorAll<HTMLElement>("[data-kit]")).filter(
		shown,
	);

function poseOf(el: HTMLElement): Pose {
	const { left, top, width, height } = el.getBoundingClientRect();

	return { x: left + width / 2, y: top + height / 2, w: width, h: height };
}

function faceOf(el: HTMLElement): Pose {
	const rect = el.getBoundingClientRect();
	const left = Math.max(rect.left, 0);
	const right = Math.min(rect.right, window.innerWidth);
	const top = Math.max(rect.top, 0);
	const bottom = Math.min(rect.bottom, window.innerHeight);

	return {
		x: (left + right) / 2,
		y: (top + bottom) / 2,
		w: right - left,
		h: bottom - top,
	};
}

function lineOf(el: HTMLElement): Line {
	const range = document.createRange();

	range.selectNodeContents(el);

	const text = range.getBoundingClientRect();
	const style = getComputedStyle(el);
	const matrix = new DOMMatrix(
		style.transform === "none" ? undefined : style.transform,
	);

	return {
		left: text.left,
		top: text.top,
		w: text.width,
		h: text.height,
		size: Number.parseFloat(style.fontSize) * matrix.a,
	};
}

export function freeze(): Stills | null {
	if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
		return null;

	const stills: Stills = {
		pieces: new Map(),
		titles: new Map(),
		slab: null,
		rule: currentLink()?.getBoundingClientRect() ?? null,
	};

	for (const el of seen()) {
		const name = nameOf(el);

		if (name === "slab")
			stills.slab ??= {
				pose: faceOf(el),
				color: getComputedStyle(el).backgroundColor,
			};
		else if (name.startsWith("title:")) {
			if (!stills.titles.has(name)) stills.titles.set(name, lineOf(el));
		} else if (!stills.pieces.has(name)) stills.pieces.set(name, poseOf(el));
	}

	return stills;
}

function settleArrivals(root: Element) {
	for (const animation of root.getAnimations({ subtree: true }))
		if (
			animation instanceof CSSAnimation &&
			ARRIVALS.has(animation.animationName)
		)
			animation.finish();
}

function fadeRest(root: Element, pieces: HTMLElement[]) {
	for (const child of root.children) {
		if (pieces.includes(child as HTMLElement)) continue;

		if (
			pieces.some((piece) => child.contains(piece)) ||
			getComputedStyle(child).display === "contents"
		)
			fadeRest(child, pieces);
		else child.animate([{ opacity: 0, offset: 0 }], FADE);
	}
}

function move(el: HTMLElement, path: Keyframe[]) {
	el.dataset.flying = "";

	const animation = el.animate(path, MOVE.duration);
	const done = () => delete el.dataset.flying;

	animation.addEventListener("finish", done);
	animation.addEventListener("cancel", done);

	return animation;
}

function slideRule(before: DOMRect | null) {
	const link = currentLink();

	if (!before || !link) return;

	const rect = link.getBoundingClientRect();

	if (Math.abs(rect.left - before.left) < 1) return;

	for (const other of document.querySelectorAll(".site-header nav ul a"))
		for (const animation of other.getAnimations({ subtree: true }))
			animation.finish();

	link.animate(
		{
			transform: [
				`translateX(${before.left - rect.left}px) scaleX(${before.width / rect.width})`,
				"translateX(0) scaleX(1)",
			],
		},
		{ ...MOVE, pseudoElement: "::after" },
	);
}

function unveil(stage: HTMLElement) {
	return stage.animate(
		[
			{ opacity: 0, offset: 0 },
			{ opacity: 0, offset: 0.55, easing: "ease-out" },
		],
		{ duration: OPEN },
	);
}

function panel(layer: HTMLElement, pose: Pose, color: string) {
	const el = document.createElement("span");

	el.className = "flight__panel";
	el.style.width = `${pose.w}px`;
	el.style.height = `${pose.h}px`;
	el.style.left = `${pose.x - pose.w / 2}px`;
	el.style.top = `${pose.y - pose.h / 2}px`;
	el.style.backgroundColor = color;
	layer.append(el);

	return el;
}

function openStage(under: HTMLElement, still: Still, stage: HTMLElement) {
	const color = getComputedStyle(stage).backgroundColor;
	const to = faceOf(stage);
	const path = plane(still.pose, to);
	const slab = panel(under, to, color);

	slab.dataset.kit = "slab";
	slab.animate(path, MOVE.duration);

	if (still.color !== color) {
		const tint = panel(under, to, still.color);

		tint.animate(path, MOVE.duration);
		tint
			.animate({ opacity: [1, 0] }, { ...MOVE, fill: "forwards" })
			.addEventListener("finish", () => tint.remove());
	}

	unveil(stage).addEventListener("finish", () => slab.remove());
}

interface Edge extends Track {
	left: number;
	right: number;
}

function edgeOf(
	still: Still | null,
	stage: HTMLElement | undefined,
): Edge | null {
	if (!still || !stage) return null;

	const [r = 0, g = 0, b = 0] = (still.color.match(/[\d.]+/g) ?? []).map(
		Number,
	);

	if (r + g + b > 160) return null;

	const { x, y, w, h } = still.pose;
	const to = faceOf(stage);

	return {
		from: y - h / 2,
		to: to.y - to.h / 2,
		leg: planeLeg(still.pose, to),
		left: x - w / 2,
		right: x + w / 2,
	};
}

function carryTitle(
	over: HTMLElement,
	el: HTMLElement,
	from: Line,
	slab: Edge | null,
) {
	const to = lineOf(el);
	const rect = el.getBoundingClientRect();
	const transformOrigin = `${to.left - rect.left}px ${to.top - rect.top}px`;
	const path = line(from, to).map((stop) => ({ ...stop, transformOrigin }));
	const covered =
		slab && from.left >= slab.left && from.left + from.w <= slab.right;
	const at = covered
		? leaving(slab, {
				from: from.top + from.h / 2,
				to: to.top + to.h / 2,
				leg: legOf(from.left - to.left, from.top - to.top),
			})
		: null;

	return () => {
		move(el, path);

		if (at === null) return;

		const double = el.cloneNode(true) as HTMLElement;
		const swap = {
			duration: TURN,
			delay: Math.max(0, at * MOVE.duration - TURN / 2),
			fill: "both" as const,
		};

		delete double.dataset.kit;
		double.style.cssText = `position: absolute; left: ${rect.left}px; top: ${rect.top}px; width: ${rect.width}px; color: var(--paper)`;
		over.append(double);
		double.animate(path, MOVE.duration);
		double
			.animate([{ opacity: 1 }, { opacity: 0 }], swap)
			.addEventListener("finish", () => double.remove());
		el.animate([{ opacity: 0, offset: 0 }], { ...swap, fill: "backwards" });
	};
}

let frame = 0;

export function land(stills: Stills, over: HTMLElement, under: HTMLElement) {
	cancelAnimationFrame(frame);
	over.replaceChildren();
	under.replaceChildren();

	frame = requestAnimationFrame(() => {
		const main = document.querySelector("main");

		if (!main) return;

		slideRule(stills.rule);
		settleArrivals(main);

		const here = seen();
		const stage = here.find((el) => el.matches("section[data-kit='slab']"));
		const slab = edgeOf(stills.slab, stage);
		const carried = new Set<string>();
		const pieces: HTMLElement[] = [];
		const departures: (() => void)[] = [];

		for (const el of here) {
			const name = nameOf(el);
			const title = stills.titles.get(name);
			const piece = stills.pieces.get(name);

			if (carried.has(name) || !(title || piece)) continue;

			carried.add(name);
			pieces.push(el);

			if (title) departures.push(carryTitle(over, el, title, slab));
			else if (piece) {
				const path = (name === "period" ? straight : swing)(piece, poseOf(el));

				departures.push(() => move(el, path));
			}
		}

		if (stage && (stills.slab || carried.size)) {
			const { slab: still } = stills;

			pieces.push(stage);
			departures.push(() =>
				still ? openStage(under, still, stage) : unveil(stage),
			);
		}

		fadeRest(main, pieces);

		for (const depart of departures) depart();
	});
}
