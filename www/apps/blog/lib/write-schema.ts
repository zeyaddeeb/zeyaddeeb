import {
	COLLECTION_ITEM_TYPES,
	GRID_SIZES,
} from "@zeyaddeeb/db/collection-options";
import { z } from "zod";
import { toHex, toHsl } from "./color";

const BARE_TAG = /<(?!img|hr)[^>]*>/gi;

const title = z.string().trim().min(1, "Title is required");

const slug = z.string().trim().min(1, "Slug is required");

const MAX_PICTURE = 700_000;
const MAX_CONTENT = 1_000_000;

const PICTURE_TYPES = [
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
	"image/avif",
	"image/svg+xml",
] as const;

export const PICTURE_ACCEPT = PICTURE_TYPES.join(",");

const webAddress = z.url({ protocol: /^https?$/ });
const secureAddress = z.url({ protocol: /^https$/ });

const link = z
	.string()
	.trim()
	.refine(
		(text) => text === "" || webAddress.safeParse(text).success,
		"Start with https:// or http://",
	);

const picture = z
	.string()
	.trim()
	.refine(
		(text) =>
			text === "" ||
			/^\/(?!\/)/.test(text) ||
			secureAddress.safeParse(text).success,
		"Start with https:// or /",
	);

const accentColor = z
	.string()
	.trim()
	.transform((text, ctx) => {
		if (text === "") return "";

		const hsl = toHsl(text);

		if (hsl) return toHex(hsl);

		ctx.addIssue({ code: "custom", message: "Use a hex color" });

		return z.NEVER;
	});

const wholeNumber = z
	.string()
	.trim()
	.regex(/^-?\d+$/, "Use a number")
	.transform(Number)
	.pipe(z.int32("Use a smaller number"));

const tags = z.string().transform((text) =>
	text
		.split(",")
		.map((tag) => tag.trim())
		.filter(Boolean),
);

const metadataObject = z.record(z.string(), z.unknown());

const metadata = z.string().transform((text, ctx) => {
	try {
		return metadataObject.parse(JSON.parse(text.trim() || "{}"));
	} catch {
		ctx.addIssue({ code: "custom", message: "Write one JSON object" });

		return z.NEVER;
	}
});

export const postSchema = z.object({
	title,
	slug,
	content: z
		.string()
		.refine(
			(html) => html.replace(BARE_TAG, "").trim() !== "",
			"Content is required",
		)
		.refine(
			(html) =>
				new TextEncoder().encode(JSON.stringify(html)).length <= MAX_CONTENT,
			"Too big to save. Use smaller pictures",
		),
	excerpt: z.string(),
	coverImage: picture,
	published: z.boolean(),
	publishedAt: z.date().nullable(),
});

export const collectionItemSchema = z.object({
	type: z.enum(COLLECTION_ITEM_TYPES),
	title,
	slug,
	description: z.string(),
	url: link,
	imageUrl: picture,
	thumbnailUrl: z.string(),
	accentColor,
	gridSize: z.enum(GRID_SIZES),
	displayOrder: wholeNumber,
	metadata,
	tags,
	featured: z.boolean(),
	published: z.boolean(),
});

const imageWidth = z
	.string()
	.trim()
	.toLowerCase()
	.transform((text, ctx) => {
		if (text === "" || text === "auto") return null;

		const [, digits, unit] = text.match(/^(\d{1,4})\s*(px|%)?$/) ?? [];
		const size = Number(digits);

		if (size > 0 && unit !== "%") return size;

		if (size > 0 && size <= 100) return `${size}%`;

		ctx.addIssue({ code: "custom", message: "Use a width like 500px or 50%" });

		return z.NEVER;
	});

export const linkSchema = z.object({
	address: z
		.string()
		.trim()
		.min(1, "Add an address")
		.refine(
			(text) =>
				/^(#|\/(?!\/)|mailto:.)/i.test(text) ||
				webAddress.safeParse(text).success,
			"Start with https://, mailto:, / or #",
		),
});

export const imageSchema = z
	.object({
		address: picture,
		file: z
			.file()
			.max(MAX_PICTURE, "Use a picture under 700 KB")
			.mime([...PICTURE_TYPES], "Use a picture, like a PNG or JPEG")
			.nullable(),
		alt: z.string().trim(),
		width: imageWidth,
	})
	.refine(({ address, file }) => address !== "" || file !== null, {
		path: ["address"],
		message: "Add an address or choose a picture",
	});

export type LinkInput = z.input<typeof linkSchema>;
export type ImageInput = z.input<typeof imageSchema>;
export type ImageOutput = z.output<typeof imageSchema>;
export type PostInput = z.input<typeof postSchema>;
export type CollectionItemInput = z.input<typeof collectionItemSchema>;
