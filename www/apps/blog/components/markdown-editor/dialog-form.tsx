import type { ReactNode, SubmitEvent } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../dialog";

interface DialogFormProps {
	id: string;
	open: boolean;
	title: string;
	action: string;
	onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
	onClose: () => void;
	onClosed: () => void;
	children: ReactNode;
}

export function DialogForm({
	id,
	open,
	title,
	action,
	onSubmit,
	onClose,
	onClosed,
	children,
}: DialogFormProps) {
	return createPortal(
		<Dialog open={open} labelledBy={id} onClose={onClose} onClosed={onClosed}>
			<form
				noValidate
				onSubmit={(event) => {
					event.stopPropagation();
					onSubmit(event);
				}}
				className="p-4 text-white"
			>
				<div className="mb-4 flex items-center gap-2">
					<h2 id={id} className="mr-auto text-lg font-medium">
						{title}
					</h2>
					<button
						type="button"
						onClick={onClose}
						className="rounded-lg px-3 py-2 text-sm text-neutral-400 transition-colors hover:text-white"
					>
						Cancel
					</button>
					<button
						type="submit"
						className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-black transition-colors hover:bg-neutral-200"
					>
						{action}
					</button>
				</div>
				{children}
			</form>
		</Dialog>,
		document.body,
	);
}
