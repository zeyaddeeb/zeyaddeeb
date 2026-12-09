"use client";

import {
	type CSSProperties,
	type KeyboardEvent,
	type MouseEvent,
	memo,
	type PointerEvent,
	useMemo,
	useRef,
} from "react";
import {
	BOLTS,
	type BoltId,
	type LaidBolt,
	perSecond,
	threadCount,
	tokensBy,
} from "./cloth";
import { seconds } from "./say";
import { THREADS, ticks, WIDTH, weave } from "./weave";

const TAGS: Record<BoltId, string> = {
	off: "one token a pass",
	copier: "copies earlier text",
	head: "one-layer guesser",
	both: "as it runs",
};

interface LoomProps {
	bolts: LaidBolt[];
	offset: number;
	total: number;
	time: number;
	focus: BoltId;
	onTime: (time: number) => void;
	onFocus: (bolt: BoltId) => void;
}

const Cloth = memo(function Cloth({
	bolt,
	offset,
	total,
}: {
	bolt: LaidBolt;
	offset: number;
	total: number;
}) {
	const woven = useMemo(() => weave(bolt, offset), [bolt, offset]);
	const hem = ((offset + bolt.total) / total) * 100;

	return (
		<>
			<svg
				className="tc-bolt__cloth"
				viewBox={`0 0 ${WIDTH} ${total}`}
				preserveAspectRatio="none"
				aria-hidden="true"
			>
				<path className="tc-thread tc-thread--heading" d={woven.heading} />
				{THREADS.map((thread) => (
					<path
						key={thread}
						className={`tc-thread tc-thread--${thread}`}
						d={woven.even[thread]}
					/>
				))}
				{THREADS.map((thread) => (
					<path
						key={`${thread}-odd`}
						className={`tc-thread tc-thread--${thread} tc-thread--odd`}
						d={woven.odd[thread]}
					/>
				))}
			</svg>
			<span className="tc-bolt__hem" style={{ top: `${hem}%` }} />
		</>
	);
});

const near = (mark: number, time: number, total: number) => {
	const gap = (mark - time) / total;
	return gap > -0.03 && gap < 0.11;
};

export function Loom({
	bolts,
	offset,
	total,
	time,
	focus,
	onTime,
	onFocus,
}: LoomProps) {
	const frame = useRef<HTMLDivElement>(null);
	const dragging = useRef(false);
	const lastPointer = useRef("mouse");
	const marks = useMemo(() => ticks(total), [total]);
	const focused = bolts.find((b) => b.id === focus) ?? bolts[bolts.length - 1];

	const locate = (clientX: number, clientY: number) => {
		const el = frame.current;
		if (!el) return;
		const box = el.getBoundingClientRect();
		const f = Math.min(1, Math.max(0, (clientY - box.top) / box.height));
		onTime(f * total);
		const columns = el.querySelectorAll<HTMLElement>("[data-bolt]");
		for (const column of columns) {
			const r = column.getBoundingClientRect();
			if (clientX >= r.left && clientX <= r.right) {
				onFocus(column.dataset.bolt as BoltId);
			}
		}
	};

	const down = (e: PointerEvent<HTMLDivElement>) => {
		lastPointer.current = e.pointerType;
		if (e.pointerType !== "mouse" || e.button !== 0) return;
		dragging.current = true;
		e.currentTarget.setPointerCapture(e.pointerId);
		locate(e.clientX, e.clientY);
	};

	const move = (e: PointerEvent<HTMLDivElement>) => {
		if (dragging.current) locate(e.clientX, e.clientY);
	};

	const up = () => {
		dragging.current = false;
	};

	const click = (e: MouseEvent<HTMLDivElement>) => {
		if (lastPointer.current !== "mouse") locate(e.clientX, e.clientY);
	};

	const step = (direction: 1 | -1) => {
		const g = time - offset;
		const ends = focused.picks.map((p) => p.end);
		if (direction > 0) {
			const next = ends.find((end) => end > g + 0.5);
			onTime(offset + (next ?? focused.total));
		} else {
			const previous = [...ends].reverse().find((end) => end < g - 0.5);
			onTime(previous === undefined ? 0 : offset + previous);
		}
	};

	const key = (e: KeyboardEvent<HTMLDivElement>) => {
		const moves: Record<string, () => void> = {
			ArrowDown: () => step(1),
			ArrowRight: () => step(1),
			ArrowUp: () => step(-1),
			ArrowLeft: () => step(-1),
			PageDown: () => onTime(Math.min(total, time + 2000)),
			PageUp: () => onTime(Math.max(0, time - 2000)),
			Home: () => onTime(0),
			End: () => onTime(total),
		};
		const action = moves[e.key];
		if (!action) return;
		e.preventDefault();
		action();
	};

	const style = { "--tc-f": time / total } as CSSProperties;

	return (
		<div className="tc-loom" style={style}>
			<div className="tc-loom__heads" aria-hidden="true">
				<span />
				{BOLTS.map((b) => (
					<span
						key={b.id}
						className="tc-loom__head"
						data-focus={focus === b.id || undefined}
					>
						<span className="tc-loom__label">
							<span className="tc-loom__long">{b.label}</span>
							<span className="tc-loom__short">{b.short}</span>
						</span>
						<span className="tc-loom__tag">{TAGS[b.id]}</span>
					</span>
				))}
			</div>

			<div
				ref={frame}
				className="tc-loom__frame"
				role="slider"
				tabIndex={0}
				aria-label="Time since the request arrived"
				aria-orientation="vertical"
				aria-valuemin={0}
				aria-valuemax={Math.round(total)}
				aria-valuenow={Math.round(time)}
				aria-valuetext={`${seconds(time)}, ${focused.id}: ${tokensBy(focused, time - offset)} of ${focused.tokens} tokens`}
				onPointerDown={down}
				onPointerMove={move}
				onPointerUp={up}
				onPointerCancel={up}
				onClick={click}
				onKeyDown={key}
			>
				<div className="tc-ruler" aria-hidden="true">
					{marks.map((m) => (
						<span
							key={m}
							className="tc-ruler__tick"
							data-near={near(m, time, total) || undefined}
							style={{ top: `${(m / total) * 100}%` }}
						>
							{m / 1000} s
						</span>
					))}
				</div>
				{bolts.map((bolt) => (
					<div
						key={bolt.id}
						className="tc-bolt"
						data-bolt={bolt.id}
						data-focus={focus === bolt.id || undefined}
					>
						<Cloth bolt={bolt} offset={offset} total={total} />
						<span className="tc-bolt__unwoven" />
					</div>
				))}
				<span className="tc-fell" aria-hidden="true">
					<span className="tc-fell__line">
						<span className="tc-fell__time">{seconds(time)}</span>
					</span>
				</span>
			</div>

			<div className="tc-loom__feet">
				<span />
				{bolts.map((bolt) => {
					const written = tokensBy(bolt, time - offset);
					return (
						<span
							key={bolt.id}
							className="tc-loom__foot"
							data-focus={focus === bolt.id || undefined}
							data-done={written === bolt.tokens || undefined}
						>
							<span className="tc-loom__seconds">
								{seconds(offset + bolt.total)}
							</span>
							<span className="tc-loom__count">
								{threadCount(bolt).toFixed(1)}
								<span className="tc-loom__unit"> tokens</span>
								<span className="tc-loom__long"> a pass</span>
								<span className="tc-loom__short">/pass</span>
							</span>
							<span className="tc-loom__written">
								{written === bolt.tokens ? (
									perSecond(bolt).toFixed(1)
								) : (
									<>
										{written}
										<span className="tc-loom__long"> of </span>
										<span className="tc-loom__short">/</span>
										{bolt.tokens}
									</>
								)}
								{written === bolt.tokens && (
									<>
										<span className="tc-loom__unit"> tokens</span>/s
									</>
								)}
							</span>
						</span>
					);
				})}
			</div>
		</div>
	);
}
