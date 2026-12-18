"use client";

import { GRID_SIZES } from "@zeyaddeeb/db/collection-options";
import { useId } from "react";
import { Controller, type UseFormReturn, useFormState } from "react-hook-form";
import { getTypeLabel, ITEM_TYPES } from "@/components/collection-type-icon";
import { ColorField } from "@/components/color-field";
import {
	errorId,
	FormField,
	TextAreaInput,
	TextInput,
} from "@/components/form-field";
import { Listbox } from "@/components/listbox";
import { Switch } from "@/components/switch";
import { generateSlug } from "@/lib/slug";
import type { CollectionItemInput } from "@/lib/write-schema";

const TYPES = ITEM_TYPES.map((value) => ({
	value,
	label: getTypeLabel(value),
}));

const SIZES = GRID_SIZES.map((value) => ({
	value,
	label: value.charAt(0).toUpperCase() + value.slice(1),
}));

type TextName = Exclude<
	keyof CollectionItemInput,
	"type" | "gridSize" | "featured" | "published"
>;

interface CollectionFormFieldsProps {
	form: UseFormReturn<CollectionItemInput>;
	autoSlug?: boolean;
}

export function CollectionFormFields({
	form,
	autoSlug = false,
}: CollectionFormFieldsProps) {
	const ids = useId();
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
			<div className="grid grid-cols-2 gap-4">
				<Controller
					control={control}
					name="type"
					render={({ field }) => (
						<FormField id={`${ids}-type`} label="Type">
							<Listbox
								id={`${ids}-type`}
								label="Type"
								placeholder="Type"
								size="large"
								options={TYPES}
								value={field.value}
								onChange={field.onChange}
							/>
						</FormField>
					)}
				/>

				<Controller
					control={control}
					name="gridSize"
					render={({ field }) => (
						<FormField id={`${ids}-size`} label="Grid Size">
							<Listbox
								id={`${ids}-size`}
								label="Grid Size"
								placeholder="Grid Size"
								size="large"
								options={SIZES}
								value={field.value}
								onChange={field.onChange}
							/>
						</FormField>
					)}
				/>
			</div>

			<TextInput
				{...text("title", followTitle)}
				label="Title"
				placeholder="Item title"
				required
			/>

			<TextInput
				{...text("slug")}
				label="Slug"
				placeholder="item-slug"
				required
			/>

			<TextAreaInput
				{...text("description")}
				label="Description"
				placeholder="Brief description"
			/>

			<TextInput
				{...text("url")}
				label="URL"
				placeholder="https://example.com"
				inputMode="url"
			/>

			<TextInput
				{...text("imageUrl")}
				label="Image URL"
				placeholder="https://example.com/image.jpg"
				inputMode="url"
			/>

			<div className="grid grid-cols-[5fr_3fr] gap-4 sm:grid-cols-2">
				<Controller
					control={control}
					name="accentColor"
					render={({ field, fieldState }) => (
						<FormField
							id={`${ids}-color`}
							label="Accent Color"
							error={fieldState.error?.message}
						>
							<ColorField
								ref={field.ref}
								id={`${ids}-color`}
								label="Accent Color"
								value={field.value}
								onChange={field.onChange}
								onBlur={field.onBlur}
								placeholder="#ff6b6b"
								invalid={fieldState.invalid}
								describedBy={errorId(`${ids}-color`)}
							/>
						</FormField>
					)}
				/>

				<TextInput
					{...text("displayOrder")}
					label="Display Order"
					placeholder="0"
					inputMode="numeric"
				/>
			</div>

			<TextInput
				{...text("tags")}
				label="Tags (comma-separated)"
				placeholder="design, inspiration, tech"
			/>

			<TextAreaInput
				{...text("metadata")}
				label="Metadata (JSON)"
				placeholder='{"key": "value"}'
				minRows={6}
				spellCheck={false}
				mono
			/>

			<div className="flex items-center gap-6 pt-2">
				<Controller
					control={control}
					name="featured"
					render={({ field }) => (
						<Switch
							label="Featured"
							checked={field.value}
							onChange={field.onChange}
						/>
					)}
				/>

				<Controller
					control={control}
					name="published"
					render={({ field }) => (
						<Switch
							label="Published"
							checked={field.value}
							onChange={field.onChange}
						/>
					)}
				/>
			</div>
		</>
	);
}
