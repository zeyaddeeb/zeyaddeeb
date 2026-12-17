"use client";

import {
	type KeyboardEvent,
	type Ref,
	type TextareaHTMLAttributes,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";

const field =
	"w-full px-3 py-2.5 bg-neutral-900 border border-neutral-800 rounded-lg text-sm text-neutral-100 placeholder:text-neutral-600 focus:outline-none focus:border-neutral-500 transition-colors aria-invalid:border-red-500/60";

export function Label({
	htmlFor,
	children,
}: {
	htmlFor: string;
	children: string;
}) {
	return (
		<label
			htmlFor={htmlFor}
			className="block text-xs font-medium uppercase tracking-wide text-neutral-500 mb-1.5"
		>
			{children}
		</label>
	);
}

export function FieldError({ id, message }: { id: string; message?: string }) {
	return (
		<p id={id} role="alert" className="min-h-5 pt-1 text-xs text-red-400">
			{message ?? ""}
		</p>
	);
}

type TextAreaProps = Omit<
	TextareaHTMLAttributes<HTMLTextAreaElement>,
	"ref" | "defaultValue" | "value"
> & {
	ref?: Ref<HTMLTextAreaElement>;
	mono?: boolean;
	minRows?: number;
	defaultValue?: string;
};

export function TextArea({
	mono,
	minRows = 3,
	className,
	onInput,
	defaultValue = "",
	...props
}: TextAreaProps) {
	const [text, setText] = useState(defaultValue);
	const type = mono ? "font-mono text-[13px]" : "";

	return (
		<div className="grid">
			<div
				aria-hidden
				className={`${field} ${type} invisible whitespace-pre-wrap break-words leading-relaxed [grid-area:1/1]`}
			>
				{`${text} `}
			</div>
			<textarea
				{...props}
				defaultValue={defaultValue}
				rows={minRows}
				onInput={(event) => {
					setText(event.currentTarget.value);
					onInput?.(event);
				}}
				className={`${field} ${type} resize-none overflow-hidden leading-relaxed [grid-area:1/1] ${className ?? ""}`}
			/>
		</div>
	);
}

type TextFieldProps = Omit<
	React.InputHTMLAttributes<HTMLInputElement>,
	"ref" | "type"
> & {
	ref?: Ref<HTMLInputElement>;
	mono?: boolean;
	numeric?: boolean;
};

export function TextField({
	ref,
	mono,
	numeric,
	className,
	...props
}: TextFieldProps) {
	return (
		<input
			{...props}
			ref={ref}
			type="text"
			inputMode={numeric ? "decimal" : undefined}
			autoComplete="off"
			spellCheck={!mono && !numeric}
			className={`${field} ${mono ? "font-mono text-[13px]" : ""} ${className ?? ""}`}
		/>
	);
}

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
	const labelId = `${id ?? own}-label`;

	return (
		<div className="flex items-start gap-3">
			<button
				id={id ?? own}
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
			<span id={labelId} className="text-sm">
				<span className="text-neutral-200">{label}</span>
				{hint && <span className="block text-xs text-neutral-500">{hint}</span>}
			</span>
		</div>
	);
}

export interface Option<T extends string> {
	value: T;
	label: string;
	detail?: string;
}

interface ListboxProps<T extends string> {
	id?: string;
	value: T | null;
	options: Option<T>[];
	onChange: (value: T) => void;
	placeholder: string;
	label: string;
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
	const selected = options.find((option) => option.value === value);

	useEffect(() => {
		if (!open) return;

		const close = (event: PointerEvent) => {
			if (!root.current?.contains(event.target as Node)) setOpen(false);
		};

		document.addEventListener("pointerdown", close);

		return () => document.removeEventListener("pointerdown", close);
	}, [open]);

	useEffect(() => {
		if (open) list.current?.focus();
	}, [open]);

	const show = () => {
		setActive(
			Math.max(
				0,
				options.findIndex((option) => option.value === value),
			),
		);
		setOpen(true);
	};

	const choose = (index: number) => {
		const option = options[index];

		if (option) onChange(option.value);

		setOpen(false);
		button.current?.focus();
	};

	const onButtonKey = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
			event.preventDefault();
			show();
		}
	};

	const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
		switch (event.key) {
			case "ArrowDown":
				event.preventDefault();
				setActive((index) => Math.min(options.length - 1, index + 1));
				break;
			case "ArrowUp":
				event.preventDefault();
				setActive((index) => Math.max(0, index - 1));
				break;
			case "Home":
				event.preventDefault();
				setActive(0);
				break;
			case "End":
				event.preventDefault();
				setActive(options.length - 1);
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
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-controls={listId}
				aria-label={`${label}: ${selected?.label ?? placeholder}`}
				aria-invalid={invalid || undefined}
				onClick={() => (open ? setOpen(false) : show())}
				onKeyDown={onButtonKey}
				className={`${field} flex items-center justify-between gap-2 text-left ${mono ? "font-mono text-[13px]" : ""}`}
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
				className="invisible absolute left-0 right-0 top-full z-20 mt-1 max-h-72 origin-top -translate-y-1 overflow-auto rounded-lg border border-neutral-800 bg-neutral-900 p-1 opacity-0 shadow-xl shadow-black/40 outline-none transition-[opacity,transform,visibility] duration-150 ease-out group-data-open/listbox:visible group-data-open/listbox:translate-y-0 group-data-open/listbox:opacity-100 motion-reduce:transition-none"
			>
				{options.map((option, index) => (
					<button
						key={option.value}
						id={`${listId}-${index}`}
						type="button"
						role="option"
						tabIndex={-1}
						aria-selected={option.value === value}
						onPointerEnter={() => setActive(index)}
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
