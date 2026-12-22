"use client";

import { usePathname } from "next/navigation";
import { useRef } from "react";
import { freeze, land } from "./flight";
import { Snapshot } from "./snapshot";
import "./kit.css";

export function Crossing() {
	const path = usePathname();
	const over = useRef<HTMLDivElement>(null);
	const under = useRef<HTMLDivElement>(null);

	return (
		<>
			<Snapshot
				at={path}
				take={freeze}
				then={(before) => {
					if (before && over.current && under.current)
						land(before, over.current, under.current);
				}}
			/>
			<div className="flight flight--under" ref={under} aria-hidden="true" />
			<div className="flight" ref={over} aria-hidden="true" />
		</>
	);
}
