"use client";

import { type ReactNode, useEffect, useEffectEvent, useRef } from "react";
import "./dialog.css";

interface DialogProps {
	open: boolean;
	labelledBy: string;
	onClose: () => void;
	onClosed?: () => void;
	children: ReactNode;
}

export function Dialog({
	open,
	labelledBy,
	onClose,
	onClosed,
	children,
}: DialogProps) {
	const dialog = useRef<HTMLDialogElement>(null);
	const scroll = useRef(0);

	const finish = useEffectEvent(() => {
		dialog.current?.close();

		if (window.scrollY !== scroll.current) window.scrollTo(0, scroll.current);

		onClosed?.();
	});

	useEffect(() => {
		const element = dialog.current;

		if (!element) return;

		if (open) {
			if (!element.open) {
				scroll.current = window.scrollY;
				element.showModal();
				element.getBoundingClientRect();
			}

			element.dataset.shown = "";

			return;
		}

		if (!element.open) return;

		let current = true;

		delete element.dataset.shown;
		Promise.allSettled(
			element.getAnimations({ subtree: true }).map((motion) => motion.finished),
		).then(() => {
			if (current) finish();
		});

		return () => {
			current = false;
		};
	}, [open]);

	return (
		<dialog
			ref={dialog}
			className="dialog"
			aria-labelledby={labelledBy}
			onCancel={(event) => {
				if (event.target !== event.currentTarget) return;

				event.preventDefault();
				onClose();
			}}
			onClose={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<button
				type="button"
				tabIndex={-1}
				aria-label="Close"
				className="dialog__shade"
				onClick={onClose}
			/>
			<div className="dialog__panel">{children}</div>
		</dialog>
	);
}
