"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { CollectionItem } from "@zeyaddeeb/db/schema";
import { useState } from "react";
import { useForm } from "react-hook-form";
import {
	createCollectionItem,
	deleteCollectionItem,
	updateCollectionItem,
} from "@/lib/actions/write";
import {
	type CollectionItemInput,
	collectionItemSchema,
} from "@/lib/write-schema";
import { CollectionFormFields } from "./collection-form";
import { CollectionPreview } from "./collection-preview";
import {
	DeleteButton,
	FormActions,
	PageHeader,
	PreviewToggle,
	type WriterUser,
} from "./form-layout";
import { useEditorActions } from "./use-editor-actions";

const EMPTY_ITEM: CollectionItemInput = {
	type: "other",
	title: "",
	slug: "",
	description: "",
	url: "",
	imageUrl: "",
	thumbnailUrl: "",
	accentColor: "",
	gridSize: "medium",
	displayOrder: "0",
	metadata: "",
	tags: "",
	featured: false,
	published: false,
};

function metadataText(metadata: CollectionItem["metadata"]) {
	return metadata && Object.keys(metadata).length > 0
		? JSON.stringify(metadata, null, 2)
		: "";
}

function toInput(item: CollectionItem): CollectionItemInput {
	return {
		type: item.type,
		title: item.title,
		slug: item.slug,
		description: item.description || "",
		url: item.url || "",
		imageUrl: item.imageUrl || "",
		thumbnailUrl: item.thumbnailUrl || "",
		accentColor: item.accentColor || "",
		gridSize: item.gridSize || "medium",
		displayOrder: String(item.displayOrder ?? 0),
		metadata: metadataText(item.metadata),
		tags: item.tags?.join(", ") ?? "",
		featured: item.featured,
		published: item.published,
	};
}

interface CollectionEditorProps {
	user: WriterUser;
	item?: CollectionItem;
}

export function CollectionEditor({ user, item }: CollectionEditorProps) {
	const [showPreview, setShowPreview] = useState(false);

	const form = useForm<CollectionItemInput>({
		resolver: zodResolver(collectionItemSchema, undefined, { raw: true }),
		defaultValues: item ? toInput(item) : EMPTY_ITEM,
	});

	const actions = useEditorActions({
		form,
		save: (values) =>
			item
				? updateCollectionItem(item.id, values)
				: createCollectionItem(values),
		savedHref: ({ slug }) => `/library/${slug}`,
		remove: item ? () => deleteCollectionItem(item.id) : undefined,
		removedHref: "/library",
		noun: "item",
	});

	return (
		<main className="min-h-screen bg-neutral-950 text-white px-6 py-12">
			<div className="max-w-6xl mx-auto">
				<PageHeader
					title={item ? "Edit Collection Item" : "Add to Library"}
					user={user}
					actions={
						<PreviewToggle
							showPreview={showPreview}
							onToggle={() => setShowPreview(!showPreview)}
						/>
					}
				/>

				<div className={`grid gap-8 ${showPreview ? "lg:grid-cols-2" : ""}`}>
					<form noValidate onSubmit={actions.submit} className="space-y-2">
						<CollectionFormFields form={form} autoSlug={!item} />

						<FormActions
							error={actions.error}
							isSubmitting={actions.isSubmitting}
							submitLabel={item ? "Save Changes" : "Create Item"}
							submittingLabel={item ? "Saving..." : "Creating..."}
							onCancel={actions.cancel}
							deleteButton={
								item && (
									<DeleteButton
										onClick={actions.destroy}
										isDeleting={actions.isDeleting}
										label="Delete Item"
									/>
								)
							}
						/>
					</form>

					{showPreview && <CollectionPreview control={form.control} />}
				</div>
			</div>
		</main>
	);
}
