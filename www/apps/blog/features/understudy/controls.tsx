"use client";

import type { Ref } from "react";
import { fieldClass } from "@/components/field";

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
			className={`${fieldClass()} ${mono ? "font-mono text-[13px]" : ""} ${className ?? ""}`}
		/>
	);
}
