import type { ReactNode } from "react";
import type { PosterStyle } from "./scenes";

type Motif = PosterStyle | "bauspiel";

const prints: Record<Motif, ReactNode> = {
	bauspiel: (
		<>
			<path
				fill="var(--red)"
				d="M2 24V12a10.5 10.5 0 0 1 21 0v12h-7V12a3.5 3.5 0 0 0-7 0v12Z"
			/>
			<circle
				cx="24"
				cy="24"
				r="7.5"
				fill="none"
				strokeWidth="7"
				stroke="var(--blue)"
				style={{ mixBlendMode: "multiply" }}
			/>
		</>
	),
	sunset: (
		<>
			<path fill="var(--ink)" d="M0 0h36v36H0z" />
			<circle fill="var(--yellow)" cx="18" cy="18" r="14" />
			<path
				stroke="var(--ink)"
				strokeWidth="2.2"
				d="M0 21h36M0 25h36M0 29h36"
			/>
		</>
	),
	target: (
		<>
			<path fill="var(--yellow)" d="M0 0h36v36H0z" />
			<circle cx="18" cy="18" r="14" fill="var(--blue)" />
			<circle cx="18" cy="18" r="9" fill="var(--paper)" />
			<circle cx="18" cy="18" r="5.25" fill="var(--red)" />
		</>
	),
	frames: (
		<>
			<path fill="var(--red)" d="M0 0h36v36H0z" />
			<path fill="var(--yellow)" d="M6 6h24v24H6z" />
			<path fill="var(--blue)" d="M12 12h12v12H12z" />
		</>
	),
	balance: (
		<>
			<path fill="var(--red)" d="M2 9l18-8 8 18-18 8z" />
			<path fill="var(--ink)" d="M0 33l36-16v3L0 36z" />
		</>
	),
	overlap: (
		<>
			<circle fill="var(--red)" cx="12.2" cy="13.6" r="11.9" />
			<path
				fill="var(--blue)"
				style={{ mixBlendMode: "multiply" }}
				d="M17.3 12.6h13a12 12 0 0 0-13 0M13.5 16.6h20a12 12 0 0 0-1.6-2H15.1q-.9 1-1.6 2M11.9 20.6H35a12 12 0 0 0-.6-2H12.5l-.6 2M11.8 22.6h23.6v2H11.8zM12.1 26.6h23l-.7 2H12.9zM14.3 30.6h18.5a12 12 0 0 1-2.2 2H16.4z"
			/>
		</>
	),
};

export function PosterMotif({ name }: { name: Motif }) {
	return (
		<svg
			className="poster__motif"
			viewBox="0 0 36 36"
			focusable="false"
			aria-hidden="true"
		>
			{prints[name]}
		</svg>
	);
}
