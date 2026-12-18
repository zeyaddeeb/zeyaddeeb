"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { fail, UNREACHABLE, type WriteResult } from "@/lib/actions/result";
import type { Written } from "@/lib/actions/write";

interface EditorActions<Values extends FieldValues> {
	form: UseFormReturn<Values>;
	save: (values: Values) => Promise<WriteResult<Written>>;
	savedHref: (written: Written, values: Values) => string;
	remove?: () => Promise<WriteResult<void>>;
	removedHref: string;
	noun: string;
}

export function useEditorActions<Values extends FieldValues>({
	form,
	save,
	savedHref,
	remove,
	removedHref,
	noun,
}: EditorActions<Values>) {
	const router = useRouter();
	const [isSubmitting, startSaving] = useTransition();
	const [isDeleting, startDeleting] = useTransition();
	const [error, setError] = useState<string | null>(null);

	const attempt = async <T>(
		run: () => Promise<WriteResult<T>>,
		hrefFor: (data: T) => string,
	) => {
		const result = await run().catch(() => fail(UNREACHABLE));

		if (result.success) router.push(hrefFor(result.data));
		else setError(result.error);
	};

	const submit = form.handleSubmit((values) => {
		setError(null);
		startSaving(() =>
			attempt(
				() => save(values),
				(written) => savedHref(written, values),
			),
		);
	});

	const destroy = () => {
		if (
			!remove ||
			!confirm(
				`Are you sure you want to delete this ${noun}? This action cannot be undone.`,
			)
		)
			return;

		setError(null);
		startDeleting(() => attempt(remove, () => removedHref));
	};

	return {
		error,
		isSubmitting,
		isDeleting,
		submit,
		destroy,
		cancel: () => router.back(),
	};
}
