"use server";

import {
	type CollectionItem,
	collectionItem,
	db,
	desc,
	eq,
	type Post,
	post,
} from "@zeyaddeeb/db";
import {
	type CollectionItemInput,
	collectionItemSchema,
	type PostInput,
	postSchema,
} from "@/lib/write-schema";
import { asAdmin } from "./admin";
import { fail, firstIssue, ok, type WriteResult } from "./result";

export type Written = { id: string; slug: string };

const adminPostColumns = {
	id: post.id,
	title: post.title,
	slug: post.slug,
	published: post.published,
	createdAt: post.createdAt,
	updatedAt: post.updatedAt,
};

const adminCollectionColumns = {
	id: collectionItem.id,
	type: collectionItem.type,
	title: collectionItem.title,
	slug: collectionItem.slug,
	published: collectionItem.published,
	featured: collectionItem.featured,
	createdAt: collectionItem.createdAt,
	updatedAt: collectionItem.updatedAt,
};

export type AdminPostRow = Pick<Post, keyof typeof adminPostColumns>;
export type AdminCollectionRow = Pick<
	CollectionItem,
	keyof typeof adminCollectionColumns
>;

const DUPLICATE_POST = "Another post already uses this slug";
const DUPLICATE_ITEM = "Another item already uses this slug";

export async function createPost(
	input: PostInput,
): Promise<WriteResult<Written>> {
	return asAdmin(
		"Failed to create post",
		async (authorId) => {
			const parsed = postSchema.safeParse(input);

			if (!parsed.success) return fail(firstIssue(parsed.error));

			const [created] = await db
				.insert(post)
				.values({
					...parsed.data,
					authorId,
					publishedAt: parsed.data.published
						? (parsed.data.publishedAt ?? new Date())
						: null,
				})
				.returning({ id: post.id, slug: post.slug });

			return created ? ok(created) : fail("Failed to create post");
		},
		DUPLICATE_POST,
	);
}

export async function updatePost(
	id: string,
	input: PostInput,
): Promise<WriteResult<Written>> {
	return asAdmin(
		"Failed to update post",
		async () => {
			const parsed = postSchema.safeParse(input);

			if (!parsed.success) return fail(firstIssue(parsed.error));

			const changes = { ...parsed.data, updatedAt: new Date() };

			if (changes.published && !changes.publishedAt) {
				const [existing] = await db
					.select({ publishedAt: post.publishedAt })
					.from(post)
					.where(eq(post.id, id));

				changes.publishedAt = existing?.publishedAt ?? new Date();
			}

			const [updated] = await db
				.update(post)
				.set(changes)
				.where(eq(post.id, id))
				.returning({ id: post.id, slug: post.slug });

			return updated ? ok(updated) : fail("Post not found");
		},
		DUPLICATE_POST,
	);
}

export async function deletePost(id: string): Promise<WriteResult<void>> {
	return asAdmin("Failed to delete post", async () => {
		const [deleted] = await db
			.delete(post)
			.where(eq(post.id, id))
			.returning({ id: post.id });

		return deleted ? ok(undefined) : fail("Post not found");
	});
}

export async function getPostForEdit(id: string): Promise<WriteResult<Post>> {
	return asAdmin("Failed to fetch post", async () => {
		const [item] = await db.select().from(post).where(eq(post.id, id)).limit(1);

		return item ? ok(item) : fail("Post not found");
	});
}

export async function getAllPostsForAdmin(): Promise<
	WriteResult<AdminPostRow[]>
> {
	return asAdmin("Failed to fetch posts", async () =>
		ok(
			await db
				.select(adminPostColumns)
				.from(post)
				.orderBy(desc(post.updatedAt)),
		),
	);
}

export async function createCollectionItem(
	input: CollectionItemInput,
): Promise<WriteResult<Written>> {
	return asAdmin(
		"Failed to create collection item",
		async (authorId) => {
			const parsed = collectionItemSchema.safeParse(input);

			if (!parsed.success) return fail(firstIssue(parsed.error));

			const [created] = await db
				.insert(collectionItem)
				.values({ ...parsed.data, authorId })
				.returning({ id: collectionItem.id, slug: collectionItem.slug });

			return created ? ok(created) : fail("Failed to create collection item");
		},
		DUPLICATE_ITEM,
	);
}

export async function updateCollectionItem(
	id: string,
	input: CollectionItemInput,
): Promise<WriteResult<Written>> {
	return asAdmin(
		"Failed to update collection item",
		async () => {
			const parsed = collectionItemSchema.safeParse(input);

			if (!parsed.success) return fail(firstIssue(parsed.error));

			const [updated] = await db
				.update(collectionItem)
				.set({ ...parsed.data, updatedAt: new Date() })
				.where(eq(collectionItem.id, id))
				.returning({ id: collectionItem.id, slug: collectionItem.slug });

			return updated ? ok(updated) : fail("Collection item not found");
		},
		DUPLICATE_ITEM,
	);
}

export async function deleteCollectionItem(
	id: string,
): Promise<WriteResult<void>> {
	return asAdmin("Failed to delete collection item", async () => {
		const [deleted] = await db
			.delete(collectionItem)
			.where(eq(collectionItem.id, id))
			.returning({ id: collectionItem.id });

		return deleted ? ok(undefined) : fail("Collection item not found");
	});
}

export async function getCollectionItemForEdit(
	id: string,
): Promise<WriteResult<CollectionItem>> {
	return asAdmin("Failed to fetch collection item", async () => {
		const [item] = await db
			.select()
			.from(collectionItem)
			.where(eq(collectionItem.id, id))
			.limit(1);

		return item ? ok(item) : fail("Collection item not found");
	});
}

export async function getAllCollectionItemsForAdmin(): Promise<
	WriteResult<AdminCollectionRow[]>
> {
	return asAdmin("Failed to fetch collection items", async () =>
		ok(
			await db
				.select(adminCollectionColumns)
				.from(collectionItem)
				.orderBy(desc(collectionItem.updatedAt)),
		),
	);
}
