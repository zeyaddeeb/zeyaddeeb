"use client";

import { useId } from "react";

interface SwitchProps {
	id?: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
	label: string;
	hint?: string;
	disabled?: boolean;
}

export function Switch({
	id,
	checked,
	onChange,
	label,
	hint,
	disabled,
}: SwitchProps) {
	const own = useId();
	const buttonId = id ?? own;
	const labelId = `${buttonId}-label`;

	return (
		<div className="flex items-start gap-3">
			<button
				id={buttonId}
				type="button"
				role="switch"
				aria-checked={checked}
				aria-labelledby={labelId}
				disabled={disabled}
				onClick={() => onChange(!checked)}
				className="group -my-2 grid h-9 w-11 shrink-0 place-items-center rounded-full disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-neutral-400"
			>
				<span
					aria-hidden
					className="relative block h-5 w-9 rounded-full border border-neutral-700 bg-neutral-900 group-aria-checked:border-neutral-200 group-aria-checked:bg-neutral-200"
				>
					<span className="absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full bg-neutral-400 transition-transform duration-150 ease-out group-aria-checked:translate-x-4 group-aria-checked:bg-neutral-950 motion-reduce:transition-none" />
				</span>
			</button>
			<label id={labelId} htmlFor={buttonId} className="cursor-pointer text-sm">
				<span className="text-neutral-200">{label}</span>
				{hint && <span className="block text-xs text-neutral-500">{hint}</span>}
			</label>
		</div>
	);
}
