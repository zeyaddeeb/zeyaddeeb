"use client";

import { useEffect, useState } from "react";
import { ThreadsLab } from "./lab";
import { TripLab } from "./trip/lab";
import "./parts.css";

export type Part = "loom" | "trip";

const PARTS: { id: Part; hash: string; title: string; note: string }[] = [
	{
		id: "loom",
		hash: "#loom",
		title: "The loom",
		note: "One answer, pass by pass",
	},
	{
		id: "trip",
		hash: "#trip",
		title: "The trip",
		note: "One chat, two clouds",
	},
];

const fromHash = (hash: string): Part =>
	PARTS.find((part) => part.hash === hash)?.id ?? "loom";

export function ThreadsParts() {
	const [active, setActive] = useState<Part>("loom");
	const [opened, setOpened] = useState(false);

	useEffect(() => {
		const sync = () => {
			const part = fromHash(window.location.hash);
			setActive(part);
			if (part === "trip") setOpened(true);
		};
		sync();
		window.addEventListener("hashchange", sync);
		return () => window.removeEventListener("hashchange", sync);
	}, []);

	const choose = (part: (typeof PARTS)[number]) => {
		setActive(part.id);
		if (part.id === "trip") setOpened(true);
		window.history.replaceState(null, "", part.hash);
	};

	return (
		<div className="tp" data-part={active}>
			<div className="tp-tabs" role="tablist" aria-label="Thread Count">
				{PARTS.map((part) => (
					<button
						key={part.id}
						type="button"
						role="tab"
						id={`tp-tab-${part.id}`}
						aria-controls={`tp-panel-${part.id}`}
						aria-selected={active === part.id}
						className="tp-tab"
						onClick={() => choose(part)}
					>
						<span className="tp-tab__title">{part.title}</span>
						<span className="tp-tab__note">{part.note}</span>
					</button>
				))}
			</div>
			<div
				role="tabpanel"
				id="tp-panel-loom"
				aria-labelledby="tp-tab-loom"
				hidden={active !== "loom"}
			>
				<ThreadsLab />
			</div>
			{opened ? (
				<div
					role="tabpanel"
					id="tp-panel-trip"
					aria-labelledby="tp-tab-trip"
					hidden={active !== "trip"}
				>
					<TripLab />
				</div>
			) : null}
		</div>
	);
}
