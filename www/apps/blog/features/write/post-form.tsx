"use client";

import dynamic from "next/dynamic";
import { useId } from "react";
import { Controller, type UseFormReturn, useFormState } from "react-hook-form";
import {
	errorId,
	FormField,
	labelId,
	TextInput,
} from "@/components/form-field";
import { Switch } from "@/components/switch";
import { generateSlug } from "@/lib/slug";
import type { PostInput } from "@/lib/write-schema";

const MarkdownEditor = dynamic(
	() =>
		import("@/components/markdown-editor").then((mod) => mod.MarkdownEditor),
	{
		ssr: false,
		loading: () => (
			<div className="h-144 bg-neutral-900 rounded-lg animate-pulse" />
		),
	},
);

type TextName = "title" | "slug" | "excerpt" | "coverImage";

interface PostFormFieldsProps {
	form: UseFormReturn<PostInput>;
	autoSlug?: boolean;
}

export function PostFormFields({
	form,
	autoSlug = false,
}: PostFormFieldsProps) {
	const contentId = useId();
	const { control, register, setValue } = form;
	const { defaultValues, dirtyFields, errors, isSubmitted } = useFormState({
		control,
	});

	const text = (name: TextName, onChange?: (value: string) => void) => ({
		...register(name, {
			onChange: (event) => onChange?.(event.target.value),
		}),
		defaultValue: defaultValues?.[name],
		error: errors[name]?.message,
	});

	const followTitle = (title: string) => {
		if (autoSlug && !dirtyFields.slug)
			setValue("slug", generateSlug(title), { shouldValidate: isSubmitted });
	};

	return (
		<>
			<TextInput
				{...text("title", followTitle)}
				label="Title"
				placeholder="Post title"
				required
			/>

			<TextInput
				{...text("slug")}
				label="Slug"
				placeholder="post-slug"
				required
			/>

			<TextInput
				{...text("excerpt")}
				label="Excerpt"
				placeholder="Brief description of the post"
			/>

			<TextInput
				{...text("coverImage")}
				label="Cover Image URL"
				placeholder="https://example.com/image.jpg"
				inputMode="url"
			/>

			<Controller
				control={control}
				name="content"
				render={({ field, fieldState }) => (
					<FormField
						id={contentId}
						label="Content"
						error={fieldState.error?.message}
						labelOnly
						required
					>
						<MarkdownEditor
							ref={field.ref}
							value={field.value}
							onChange={field.onChange}
							onBlur={field.onBlur}
							placeholder="Write your post content here..."
							labelledBy={labelId(contentId)}
							describedBy={errorId(contentId)}
							invalid={fieldState.invalid}
						/>
					</FormField>
				)}
			/>

			<Controller
				control={control}
				name="published"
				render={({ field }) => (
					<Switch
						label="Publish immediately"
						checked={field.value}
						onChange={field.onChange}
					/>
				)}
			/>
		</>
	);
}
