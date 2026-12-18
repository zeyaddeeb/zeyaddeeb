"use client";

import { type ComponentProps, type ReactNode, useId } from "react";
import { type FieldSize, fieldClass } from "./field";
import { FieldError } from "./field-error";
import { TextArea } from "./text-area";

interface FormFieldProps {
	id: string;
	label: string;
	labelOnly?: boolean;
	required?: boolean;
	error?: string;
	children: ReactNode;
}

export function errorId(id: string) {
	return `${id}-error`;
}

export function labelId(id: string) {
	return `${id}-label`;
}

export function FormField({
	id,
	label,
	labelOnly,
	required,
	error,
	children,
}: FormFieldProps) {
	const look = "block text-sm font-medium mb-2";
	const text = (
		<>
			{label}
			{required && (
				<span aria-hidden className="text-red-400 ml-1">
					*
				</span>
			)}
		</>
	);

	return (
		<div>
			{labelOnly ? (
				<span id={labelId(id)} className={look}>
					{text}
				</span>
			) : (
				<label id={labelId(id)} htmlFor={id} className={look}>
					{text}
				</label>
			)}
			{children}
			<FieldError id={errorId(id)} message={error} />
		</div>
	);
}

type FieldProps<T> = T & { label: string; error?: string };

type TextInputProps = Omit<
	ComponentProps<"input">,
	"id" | "className" | "type" | "size"
> & {
	type?: "text" | "email" | "password";
	size?: FieldSize;
};

export function TextInput({
	label,
	error,
	required,
	type = "text",
	size = "large",
	autoComplete = "off",
	...props
}: FieldProps<TextInputProps>) {
	const id = useId();

	return (
		<FormField id={id} label={label} required={required} error={error}>
			<input
				{...props}
				id={id}
				type={type}
				autoComplete={autoComplete}
				required={required}
				aria-invalid={Boolean(error) || undefined}
				aria-describedby={errorId(id)}
				className={fieldClass(size)}
			/>
		</FormField>
	);
}

export function TextAreaInput({
	label,
	error,
	...props
}: FieldProps<Omit<ComponentProps<typeof TextArea>, "id" | "size">>) {
	const id = useId();

	return (
		<FormField id={id} label={label} error={error}>
			<TextArea
				{...props}
				id={id}
				size="large"
				aria-invalid={Boolean(error) || undefined}
				aria-describedby={errorId(id)}
			/>
		</FormField>
	);
}
