import type { CSSProperties } from "react";
import "./uh-oh.css";

interface Letter {
	id: string;
	form: "arch" | "bar" | "ring" | "disc";
	color: string;
	col: number;
	row: number;
	w: number;
	h: number;
	from?: number;
	rise?: number;
}

const letters: Letter[] = [
	{
		id: "arch",
		form: "arch",
		color: "red",
		col: 4,
		row: 2,
		w: 3,
		h: 3,
		from: 2,
	},
	{
		id: "stem",
		form: "bar",
		color: "ink",
		col: 4,
		row: 0,
		w: 1,
		h: 5,
		from: 2,
	},
	{
		id: "ring",
		form: "ring",
		color: "blue",
		col: 9,
		row: 2,
		w: 3,
		h: 3,
		from: -7,
	},
	{
		id: "arch2",
		form: "arch",
		color: "red",
		col: 13,
		row: 2,
		w: 3,
		h: 3,
		from: -2,
	},
	{
		id: "stem2",
		form: "bar",
		color: "ink",
		col: 13,
		row: 0,
		w: 1,
		h: 5,
		from: -2,
	},
	{
		id: "short",
		form: "bar",
		color: "ink",
		col: 17,
		row: 0,
		w: 1,
		h: 3,
		from: -2,
		rise: 2,
	},
	{
		id: "dot",
		form: "disc",
		color: "red",
		col: 17,
		row: 4,
		w: 1,
		h: 1,
		from: -2,
		rise: -4,
	},
];

export function UhOh() {
	return (
		<div className="uh-oh" role="img" aria-label="Uh oh!">
			<svg className="uh-oh__gap" viewBox="0 0 3 3" aria-hidden="true">
				<path
					fill="none"
					stroke="currentColor"
					vectorEffect="non-scaling-stroke"
					d="M0 0v1.5a1.5 1.5 0 0 0 3 0V0H2v1.5a.5.5 0 0 1-1 0V0Z"
				/>
			</svg>
			{letters.map((letter) => (
				<span
					key={letter.id}
					className="piece uh-oh__piece"
					data-form={letter.form}
					data-bends={(letter.form === "bar" && !!letter.rise) || undefined}
					style={
						{
							"--col": letter.col,
							"--row": letter.row,
							"--w": letter.w,
							"--h": letter.h,
							"--from": letter.from,
							"--rise": letter.rise ?? 0,
							background: `var(--${letter.color})`,
						} as CSSProperties
					}
				/>
			))}
		</div>
	);
}
