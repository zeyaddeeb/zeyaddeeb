"use client";

import { useEffect, useRef } from "react";
import type { LoomRequest } from "./requests";

export function RequestSheet({
	request,
	open,
	onClose,
}: {
	request: LoomRequest;
	open: boolean;
	onClose: () => void;
}) {
	const sheet = useRef<HTMLDialogElement>(null);

	useEffect(() => {
		const d = sheet.current;
		if (!d) return;
		if (open && !d.open) d.showModal();
		if (!open && d.open) d.close();
	}, [open]);

	useEffect(() => {
		const d = sheet.current;
		if (!d) return;
		const closed = () => onClose();
		const backdrop = (e: MouseEvent) => {
			if (e.target === d) d.close();
		};
		d.addEventListener("close", closed);
		d.addEventListener("click", backdrop);
		return () => {
			d.removeEventListener("close", closed);
			d.removeEventListener("click", backdrop);
		};
	}, [onClose]);

	return (
		<dialog ref={sheet} className="tc-sheet" aria-labelledby="tc-sheet-title">
			<header className="tc-sheet__head">
				<div>
					<p className="tc-sheet__eyebrow">
						{request.think ? "Sent with thinking on" : "Sent with thinking off"}
						, greedy, at most {request.limit} tokens
					</p>
					<h2 id="tc-sheet-title">{request.label}</h2>
				</div>
				<button
					type="button"
					className="tc-sheet__close"
					aria-label="Close"
					onClick={() => sheet.current?.close()}
				>
					<svg
						className="tc-sheet__x"
						viewBox="0 0 16 16"
						width="16"
						height="16"
						aria-hidden="true"
					>
						<path d="M3 3 13 13M13 3 3 13" />
					</svg>
				</button>
			</header>
			<pre className="tc-sheet__ask">{request.ask}</pre>
		</dialog>
	);
}
