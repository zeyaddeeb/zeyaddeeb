import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useEffectEvent, useId, useRef } from "react";
import { useForm } from "react-hook-form";
import { type LinkInput, linkSchema } from "@/lib/write-schema";
import { TextInput } from "../form-field";
import { DialogForm } from "./dialog-form";

interface LinkDialogProps {
	open: boolean;
	initial: string;
	onClose: () => void;
	onLink: (address: string) => void;
}

export function LinkDialog({
	open,
	initial,
	onClose,
	onLink,
}: LinkDialogProps) {
	const id = useId();
	const chosen = useRef<string | null>(null);
	const field = useRef<HTMLInputElement>(null);
	const { register, handleSubmit, reset, formState } = useForm<LinkInput>({
		resolver: zodResolver(linkSchema),
		defaultValues: { address: "" },
	});
	const { ref: registerField, ...address } = register("address");

	const start = useEffectEvent(() => {
		chosen.current = null;
		reset({ address: initial }, { keepFieldsRef: true });
		field.current?.focus();
		field.current?.select();
	});

	useEffect(() => {
		if (open) start();
	}, [open]);

	return (
		<DialogForm
			id={id}
			open={open}
			title={initial ? "Edit link" : "Insert link"}
			action={initial ? "Save" : "Insert"}
			onSubmit={handleSubmit(({ address }) => {
				chosen.current = address;
				onClose();
			})}
			onClose={onClose}
			onClosed={() => {
				if (chosen.current) onLink(chosen.current);
			}}
		>
			<TextInput
				{...address}
				ref={(node) => {
					registerField(node);
					field.current = node;
				}}
				size="regular"
				label="Address"
				error={formState.errors.address?.message}
				placeholder="https://example.com"
				inputMode="url"
				autoCapitalize="none"
			/>
		</DialogForm>
	);
}
