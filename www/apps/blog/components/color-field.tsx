"use client";

import { type Ref, useEffect, useId, useRef, useState } from "react";
import { type Hsl, toHex, toHsl } from "@/lib/color";
import { fieldClass } from "./field";
import { Slider } from "./slider";
import { useLeave } from "./use-leave";

const START: Hsl = { h: 0, s: 100, l: 71 };
const RAINBOW = `linear-gradient(to right, ${[0, 60, 120, 180, 240, 300, 360]
	.map((h) => `hsl(${h} 100% 50%)`)
	.join(", ")})`;

interface ColorFieldProps {
	ref?: Ref<HTMLInputElement>;
	id?: string;
	label: string;
	value: string;
	onChange: (value: string) => void;
	onBlur?: () => void;
	placeholder?: string;
	invalid?: boolean;
	describedBy?: string;
}

export function ColorField({
	ref,
	id,
	label,
	value,
	onChange,
	onBlur,
	placeholder,
	invalid,
	describedBy,
}: ColorFieldProps) {
	const panelId = useId();
	const [open, setOpen] = useState(false);
	const [picked, setPicked] = useState<Hsl>(() => toHsl(value) ?? START);
	const root = useRef<HTMLDivElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const first = useRef<HTMLDivElement>(null);
	const typed = toHsl(value);
	const hsl = typed && toHex(typed) !== toHex(picked) ? typed : picked;
	const { h, s, l } = hsl;

	useLeave(open, root, () => setOpen(false));

	useEffect(() => {
		if (open) first.current?.focus();
	}, [open]);

	const set = (part: Partial<Hsl>) => {
		const next = { ...hsl, ...part };

		setPicked(next);
		onChange(toHex(next));
	};

	return (
		<div
			ref={root}
			className="group/color relative flex gap-2"
			data-open={open || undefined}
		>
			<input
				ref={ref}
				id={id}
				type="text"
				aria-invalid={invalid || undefined}
				aria-describedby={describedBy}
				onBlur={onBlur}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				placeholder={placeholder}
				autoComplete="off"
				spellCheck={false}
				className={`${fieldClass("large")} min-w-0 flex-1`}
			/>
			<button
				ref={button}
				type="button"
				aria-label={`Pick a color for ${label}`}
				aria-haspopup="dialog"
				aria-expanded={open}
				aria-controls={panelId}
				onClick={() => setOpen(!open)}
				className="relative w-12 shrink-0 overflow-hidden rounded-lg border border-neutral-700 bg-neutral-900 focus-visible:outline-2 focus-visible:outline-neutral-400"
				style={typed ? { background: toHex(typed) } : undefined}
			>
				{!typed && (
					<svg
						aria-hidden
						viewBox="0 0 48 48"
						preserveAspectRatio="none"
						className="absolute inset-0 h-full w-full text-neutral-600"
					>
						<path d="M0 48 48 0" stroke="currentColor" strokeWidth="1.5" />
					</svg>
				)}
			</button>
			<div
				id={panelId}
				role="dialog"
				aria-label={label}
				onKeyDown={(event) => {
					if (event.key !== "Escape") return;

					event.preventDefault();
					setOpen(false);
					button.current?.focus();
				}}
				className="invisible absolute left-0 top-full z-20 mt-1 w-64 origin-top -translate-y-1 rounded-lg border border-neutral-800 bg-neutral-900 p-3 opacity-0 shadow-xl shadow-black/40 transition-[opacity,transform,visibility] duration-150 ease-out group-data-open/color:visible group-data-open/color:translate-y-0 group-data-open/color:opacity-100 group-data-open/color:transition-[opacity,transform] motion-reduce:transition-none"
			>
				<Slider
					ref={first}
					label="Hue"
					value={h}
					max={360}
					unit="°"
					track={RAINBOW}
					thumb={`hsl(${h} 100% 50%)`}
					onChange={(next) => set({ h: next })}
				/>
				<Slider
					label="Saturation"
					value={s}
					max={100}
					unit="%"
					track={`linear-gradient(to right, hsl(${h} 0% ${l}%), hsl(${h} 100% ${l}%))`}
					thumb={`hsl(${h} ${s}% ${l}%)`}
					onChange={(next) => set({ s: next })}
				/>
				<Slider
					label="Lightness"
					value={l}
					max={100}
					unit="%"
					track={`linear-gradient(to right, #000, hsl(${h} ${s}% 50%), #fff)`}
					thumb={`hsl(${h} ${s}% ${l}%)`}
					onChange={(next) => set({ l: next })}
				/>
			</div>
		</div>
	);
}
