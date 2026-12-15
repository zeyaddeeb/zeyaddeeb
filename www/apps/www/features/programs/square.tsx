"use client";

import { useCallback, useEffect, useRef } from "react";
import { number, parse, write } from "./formula";
import type { Tile } from "./model";
import type { Ghost, Picked, Picture, Slot } from "./protocol";
import { TONES } from "./use-crowd";

const LABEL_W = 104;
const LABEL_H = 38;
const RING = 12;

interface Paint {
	paper: string;
	ink: string;
	ghost: string;
	mark: string;
	inks: string[];
	font: string;
}

function readPaint(el: HTMLElement): Paint {
	const css = getComputedStyle(el);
	const get = (name: string) => css.getPropertyValue(name).trim();

	return {
		paper: get("--paper"),
		ink: get("--ink"),
		ghost: get("--ep-ghost"),
		mark: get("--ep-mark"),
		inks: TONES.map((_, i) => get(`--ep-on-${i}`)),
		font: get("--font-mono") || "monospace",
	};
}

function label(tile: Tile) {
	if (tile.kind === "memo") {
		return tile.seeds.length === 0
			? `start ${number(tile.next ?? 0)}`
			: `remember, then ${number(tile.next ?? 0)}`;
	}

	return write(parse(tile.rule));
}

function fit(g: CanvasRenderingContext2D, text: string, width: number) {
	if (g.measureText(text).width <= width) return text;

	let cut = text;

	while (cut.length > 1 && g.measureText(`${cut}…`).width > width) {
		cut = cut.slice(0, -1);
	}

	return `${cut.trimEnd()}…`;
}

function ring(
	g: CanvasRenderingContext2D,
	[x = 0, y = 0, w = 0, h = 0]: number[],
	radius: number,
) {
	g.beginPath();
	g.arc(x + w / 2, y + h / 2, radius, 0, Math.PI * 2);
	g.stroke();
}

function paintPicture(
	g: CanvasRenderingContext2D,
	picture: Picture,
	ghosts: Ghost[],
	paint: Paint,
	px: number,
	size: number,
	dpr: number,
) {
	const k = px / picture.res;
	const css = px / size;

	g.fillStyle = paint.paper;
	g.fillRect(0, 0, px, px);

	if (picture.hasData && ghosts.length > 0) {
		g.strokeStyle = paint.ghost;
		g.lineWidth = Math.max(1, dpr);

		for (const q of ghosts)
			g.strokeRect(q.x * px, q.y * px, q.w * px, q.h * px);
	}

	g.imageSmoothingEnabled = true;
	g.drawImage(picture.image, 0, 0, px, px);
	g.strokeStyle = paint.ink;

	for (const tile of picture.tiles) {
		const w = tile.w * k;
		const h = tile.h * k;

		g.lineWidth = Math.min(w, h) >= 36 * css ? 2 * dpr : dpr;
		g.strokeRect(tile.x * k, tile.y * k, w, h);
	}

	g.textBaseline = "top";

	for (const tile of picture.tiles) {
		const w = tile.w * k;
		const h = tile.h * k;

		if (w < LABEL_W * css || h < LABEL_H * css) continue;

		const pad = 8 * css;

		g.fillStyle = paint.inks[tile.tone] ?? paint.ink;
		g.font = `500 ${12 * css}px ${paint.font}`;
		g.fillText(
			fit(g, label(tile), w - 2 * pad),
			tile.x * k + pad,
			tile.y * k + pad,
		);

		if (h < 56 * css) continue;

		const said =
			tile.kind === "silent"
				? "never answers"
				: `says ${number(tile.next ?? 0)}`;

		g.font = `400 ${10.5 * css}px ${paint.font}`;
		g.globalAlpha = 0.8;
		g.fillText(
			fit(g, `${said} · ${tile.bits} bits`, w - 2 * pad),
			tile.x * k + pad,
			tile.y * k + pad + 17 * css,
		);
		g.globalAlpha = 1;
	}

	g.strokeStyle = paint.ink;
	g.lineWidth = 2 * dpr;

	for (const tile of picture.leaders) {
		if (Math.max(tile.w, tile.h) * k >= 14 * css) continue;

		ring(g, [tile.x * k, tile.y * k, tile.w * k, tile.h * k], RING * css);
	}
}

export function Square({
	slot,
	picture,
	focus,
	reduced,
	name,
	onFit,
	onPick,
	onLeave,
}: {
	slot: Slot;
	picture: Picture | null;
	focus: Picked | null;
	reduced: boolean;
	name: string;
	onFit: (slot: Slot, size: number) => void;
	onPick: (slot: Slot, x: number, y: number) => void;
	onLeave: () => void;
}) {
	const box = useRef<HTMLDivElement>(null);
	const base = useRef<HTMLCanvasElement>(null);
	const veil = useRef<HTMLCanvasElement>(null);
	const mark = useRef<HTMLCanvasElement>(null);
	const ghosts = useRef<Ghost[]>([]);
	const shown = useRef<Picture | null>(null);
	const size = useRef(0);
	const pending = useRef(0);

	const drawMark = useCallback(
		(picked: Picked | null) => {
			const el = box.current;
			const canvas = mark.current;
			const px = base.current?.width ?? 0;

			if (!el || !canvas || !shown.current || px === 0) return;

			if (canvas.width !== px) {
				canvas.width = px;
				canvas.height = px;
			}

			const g = canvas.getContext("2d");

			if (!g) return;

			g.clearRect(0, 0, px, px);

			if (!picked) return;

			const css = px / size.current;
			const { x, y, w, h } = picked.places[slot];
			const r = [x * px, y * px, w * px, h * px];
			const [left = 0, top = 0, wide = 0, tall = 0] = r;

			g.lineWidth = 3 * css;
			g.strokeStyle = readPaint(el).mark;

			if (Math.min(wide, tall) >= 10 * css) {
				g.strokeRect(
					left + 1.5 * css,
					top + 1.5 * css,
					wide - 3 * css,
					tall - 3 * css,
				);
			} else if (wide > 0 || tall > 0) {
				ring(g, r, (RING + 4) * css);
			}
		},
		[slot],
	);

	useEffect(() => {
		const el = box.current;

		if (!el) return;

		const ro = new ResizeObserver(([entry]) => {
			size.current = Math.floor(entry?.contentRect.width ?? 0);
			onFit(slot, size.current);
		});

		ro.observe(el);

		return () => ro.disconnect();
	}, [slot, onFit]);

	useEffect(() => {
		const el = box.current;
		const canvas = base.current;
		const over = veil.current;

		if (!el || !canvas || !over || !picture || size.current <= 0) return;

		const before = shown.current;

		if (before && before.version !== picture.version && !reduced) {
			over.width = canvas.width;
			over.height = canvas.height;
			over.getContext("2d")?.drawImage(canvas, 0, 0);
			over.style.transition = "none";
			over.style.opacity = "1";
			void over.offsetWidth;
			over.style.transition = "";
			over.style.opacity = "0";
		}

		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const px = Math.round(size.current * dpr);

		if (canvas.width !== px) {
			canvas.width = px;
			canvas.height = px;
		}

		const g = canvas.getContext("2d");

		if (!g) return;

		if (ghosts.current.length === 0) ghosts.current = picture.ghosts;

		paintPicture(
			g,
			picture,
			ghosts.current,
			readPaint(el),
			px,
			size.current,
			dpr,
		);

		if (before && before !== picture) before.image.close();

		shown.current = picture;
	}, [picture, reduced]);

	useEffect(() => {
		if (picture) drawMark(focus);
	}, [focus, picture, drawMark]);

	const pick = (clientX: number, clientY: number) => {
		const canvas = base.current;

		if (!canvas || !shown.current) return;

		const rect = canvas.getBoundingClientRect();

		onPick(
			slot,
			(clientX - rect.left) / rect.width,
			(clientY - rect.top) / rect.height,
		);
	};

	return (
		<div className="ep-square" ref={box}>
			<canvas
				ref={base}
				className="ep-square__canvas"
				role="img"
				aria-label={name}
				onPointerMove={(e) => {
					if (e.pointerType !== "mouse") return;

					const { clientX, clientY } = e;

					cancelAnimationFrame(pending.current);
					pending.current = requestAnimationFrame(() => pick(clientX, clientY));
				}}
				onPointerLeave={(e) => {
					if (e.pointerType !== "mouse") return;

					cancelAnimationFrame(pending.current);
					onLeave();
				}}
				onPointerDown={(e) => {
					if (e.pointerType !== "mouse") pick(e.clientX, e.clientY);
				}}
			/>
			<canvas ref={veil} className="ep-square__veil" />
			<canvas ref={mark} className="ep-square__mark" />
		</div>
	);
}
