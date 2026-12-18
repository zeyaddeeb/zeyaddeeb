"use client";

import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { type FieldSize, fieldClass } from "./field";
import { matchOption } from "./listbox-match";
import { useLeave } from "./use-leave";

const TYPING_PAUSE = 600;

export interface Option<T extends string> {
	value: T;
	label: string;
	detail?: string;
}

interface ListboxProps<T extends string> {
	id?: string;
	value: T | null;
	options: readonly Option<T>[];
	onChange: (value: T) => void;
	placeholder: string;
	label: string;
	size?: FieldSize;
	disabled?: boolean;
	invalid?: boolean;
	mono?: boolean;
}

export function Listbox<T extends string>({
	id,
	value,
	options,
	onChange,
	placeholder,
	label,
	size = "regular",
	disabled,
	invalid,
	mono,
}: ListboxProps<T>) {
	const own = useId();
	const buttonId = id ?? own;
	const listId = `${buttonId}-list`;
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const root = useRef<HTMLDivElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const typed = useRef({ text: "", at: 0 });
	const selected = options.find((option) => option.value === value);

	useLeave(open, root, () => setOpen(false));

	useEffect(() => {
		if (open) list.current?.focus();
	}, [open]);

	const move = (index: number) => {
		const box = list.current;
		const item = box?.children[index];

		setActive(index);

		if (!box || !(item instanceof HTMLElement)) return;

		const top = item.offsetTop;
		const bottom = top + item.offsetHeight;

		if (top < box.scrollTop) box.scrollTop = top;
		else if (bottom > box.scrollTop + box.clientHeight)
			box.scrollTop = bottom - box.clientHeight;
	};

	const show = () => {
		const index = Math.max(
			0,
			options.findIndex((option) => option.value === value),
		);

		typed.current = { text: "", at: 0 };
		move(index);
		setOpen(true);

		return index;
	};

	const choose = (index: number) => {
		const option = options[index];

		if (option) onChange(option.value);

		setOpen(false);
		button.current?.focus();
	};

	const type = (event: KeyboardEvent, from: number) => {
		const last = typed.current;
		const text =
			event.timeStamp - last.at < TYPING_PAUSE
				? last.text + event.key
				: event.key;
		const index = matchOption(
			options.map((option) => option.label),
			text,
			from,
		);

		typed.current = { text, at: event.timeStamp };

		if (index >= 0) move(index);
	};

	const isTyping = (event: KeyboardEvent) =>
		event.key.length === 1 &&
		event.key !== " " &&
		!event.ctrlKey &&
		!event.metaKey &&
		!event.altKey;

	const onButtonKey = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
			event.preventDefault();
			show();
		} else if (isTyping(event)) {
			event.preventDefault();
			type(event, show());
		}
	};

	const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
		switch (event.key) {
			case "ArrowDown":
				event.preventDefault();
				move(Math.min(options.length - 1, active + 1));
				break;
			case "ArrowUp":
				event.preventDefault();
				move(Math.max(0, active - 1));
				break;
			case "Home":
				event.preventDefault();
				move(0);
				break;
			case "End":
				event.preventDefault();
				move(options.length - 1);
				break;
			case "Enter":
			case " ":
				event.preventDefault();
				choose(active);
				break;
			case "Escape":
				event.preventDefault();
				setOpen(false);
				button.current?.focus();
				break;
			case "Tab":
				setOpen(false);
				break;
			default:
				if (isTyping(event)) {
					event.preventDefault();
					type(event, active);
				}
		}
	};

	return (
		<div
			ref={root}
			className="group/listbox relative"
			data-open={open || undefined}
		>
			<button
				ref={button}
				id={buttonId}
				type="button"
				disabled={disabled}
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-controls={listId}
				aria-label={`${label}: ${selected?.label ?? placeholder}`}
				aria-invalid={invalid || undefined}
				onClick={() => {
					if (open) setOpen(false);
					else show();
				}}
				onKeyDown={onButtonKey}
				className={`${fieldClass(size)} flex items-center justify-between gap-2 text-left disabled:opacity-40 ${mono ? "font-mono text-[13px]" : ""}`}
			>
				<span className={selected ? "truncate" : "truncate text-neutral-500"}>
					{selected?.label ?? placeholder}
				</span>
				<svg
					aria-hidden
					viewBox="0 0 12 12"
					className="h-3 w-3 shrink-0 text-neutral-500 transition-transform duration-150 group-data-open/listbox:rotate-180 motion-reduce:transition-none"
				>
					<path
						d="M2.5 4.5 6 8l3.5-3.5"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.5"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			</button>
			<div
				ref={list}
				id={listId}
				role="listbox"
				tabIndex={-1}
				aria-labelledby={buttonId}
				aria-activedescendant={open ? `${listId}-${active}` : undefined}
				onKeyDown={onListKey}
				className="invisible absolute left-0 right-0 top-full z-20 mt-1 max-h-72 origin-top -translate-y-1 overflow-auto rounded-lg border border-neutral-800 bg-neutral-900 p-1 opacity-0 shadow-xl shadow-black/40 outline-none transition-[opacity,transform,visibility] duration-150 ease-out group-data-open/listbox:visible group-data-open/listbox:translate-y-0 group-data-open/listbox:opacity-100 group-data-open/listbox:transition-[opacity,transform] motion-reduce:transition-none"
			>
				{options.map((option, index) => (
					<button
						key={option.value}
						id={`${listId}-${index}`}
						type="button"
						role="option"
						tabIndex={-1}
						aria-selected={option.value === value}
						onPointerMove={() => setActive(index)}
						onClick={() => choose(index)}
						className={`block w-full cursor-pointer rounded-md px-2.5 py-2 text-left text-sm ${index === active ? "bg-neutral-800" : ""}`}
					>
						<span
							className={`flex items-center justify-between gap-2 ${mono ? "font-mono text-[13px]" : ""}`}
						>
							{option.label}
							{option.value === value && (
								<svg aria-hidden viewBox="0 0 12 12" className="h-3 w-3">
									<path
										d="M2.5 6.5 5 9l4.5-5.5"
										fill="none"
										stroke="currentColor"
										strokeWidth="1.5"
										strokeLinecap="round"
										strokeLinejoin="round"
									/>
								</svg>
							)}
						</span>
						{option.detail && (
							<span className="mt-0.5 block text-xs text-neutral-500">
								{option.detail}
							</span>
						)}
					</button>
				))}
			</div>
		</div>
	);
}
