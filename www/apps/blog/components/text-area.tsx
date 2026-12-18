"use client";

import { type Ref, type TextareaHTMLAttributes, useState } from "react";
import { type FieldSize, fieldClass } from "./field";

type TextAreaProps = Omit<
	TextareaHTMLAttributes<HTMLTextAreaElement>,
	"ref" | "defaultValue" | "value" | "rows"
> & {
	ref?: Ref<HTMLTextAreaElement>;
	size?: FieldSize;
	mono?: boolean;
	minRows?: number;
	defaultValue?: string;
};

export function TextArea({
	size = "regular",
	mono,
	minRows = 3,
	className,
	onInput,
	defaultValue = "",
	...props
}: TextAreaProps) {
	const [typed, setTyped] = useState(defaultValue);
	const look = `${fieldClass(size)} ${mono ? "font-mono text-[13px]" : ""} leading-relaxed [grid-area:1/1] ${className ?? ""}`;

	return (
		<div className="grid">
			<div
				aria-hidden
				className={`${look} invisible whitespace-pre-wrap break-words`}
			>
				{`${typed} `}
			</div>
			<textarea
				{...props}
				defaultValue={defaultValue}
				rows={minRows}
				onInput={(event) => {
					setTyped(event.currentTarget.value);
					onInput?.(event);
				}}
				className={`${look} resize-none overflow-hidden`}
			/>
		</div>
	);
}
