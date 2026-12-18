import { describe, expect, it } from "vitest";
import {
	type CollectionItemInput,
	collectionItemSchema,
	type ImageInput,
	imageSchema,
	linkSchema,
	type PostInput,
	postSchema,
} from "./write-schema";

const item: CollectionItemInput = {
	type: "book",
	title: "A book",
	slug: "a-book",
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

const post: PostInput = {
	title: "A post",
	slug: "a-post",
	content: "<p>Hello</p>",
	excerpt: "",
	coverImage: "",
	published: false,
	publishedAt: null,
};

function trouble(changes: Partial<CollectionItemInput>) {
	const result = collectionItemSchema.safeParse({ ...item, ...changes });

	return result.error?.issues.map((issue) => issue.path.join(".")) ?? [];
}

describe("collectionItemSchema", () => {
	it("turns the form's text into what the database stores", () => {
		const parsed = collectionItemSchema.parse({
			...item,
			title: "  A book ",
			accentColor: "#8B4513",
			displayOrder: " -7 ",
			metadata: '{"year": 1990}',
			tags: "design, , tech ,",
		});

		expect(parsed).toMatchObject({
			title: "A book",
			accentColor: "#8b4513",
			displayOrder: -7,
			metadata: { year: 1990 },
			tags: ["design", "tech"],
		});
	});

	it("accepts every optional field left empty", () => {
		expect(collectionItemSchema.parse(item)).toMatchObject({
			accentColor: "",
			metadata: {},
			tags: [],
			url: "",
		});
	});

	it("widens short hex, since the library page appends an alpha pair", () => {
		expect(
			collectionItemSchema.parse({ ...item, accentColor: "#f60" }).accentColor,
		).toBe("#ff6600");
	});

	it("names the field that is wrong", () => {
		expect(trouble({ title: "  " })).toEqual(["title"]);
		expect(trouble({ accentColor: "red" })).toEqual(["accentColor"]);

		for (const metadata of ['{"year"', "12", "[1]", "null", '"text"'])
			expect(trouble({ metadata })).toEqual(["metadata"]);

		for (const displayOrder of ["", "1.5", "seven", "99999999999"])
			expect(trouble({ displayOrder })).toEqual(["displayOrder"]);

		for (const url of ["example.com", "/a", "javascript:alert(1)"])
			expect(trouble({ url })).toEqual(["url"]);

		for (const imageUrl of [
			"example.com/a.jpg",
			"//a.jpg",
			"http://a.com/a.jpg",
		])
			expect(trouble({ imageUrl })).toEqual(["imageUrl"]);

		for (const imageUrl of ["/a.jpg", "https://a.com/a.jpg"])
			expect(trouble({ imageUrl })).toEqual([]);

		expect(trouble({ slug: " " })).toEqual(["slug"]);
	});
});

describe("postSchema", () => {
	it("refuses a post with nothing in it", () => {
		for (const content of ["", "<p></p>", "<p> </p><h1></h1>"])
			expect(postSchema.safeParse({ ...post, content }).success).toBe(false);
	});

	it("accepts text, a picture alone and a code block", () => {
		for (const content of [
			"<p>Hi</p>",
			'<p><img src="https://example.com/a.png"></p>',
			"<pre><code>x</code></pre>",
		])
			expect(postSchema.safeParse({ ...post, content }).success).toBe(true);
	});

	it("refuses a post the server could not receive", () => {
		const content = (kb: number) =>
			postSchema.safeParse({ ...post, content: "x".repeat(kb * 1000) }).success;

		expect(content(900)).toBe(true);
		expect(content(1001)).toBe(false);
	});
});

describe("linkSchema", () => {
	it("accepts what the public page keeps and nothing else", () => {
		const fits = (address: string) => linkSchema.safeParse({ address }).success;

		for (const address of [
			" https://example.com ",
			"http://example.com",
			"mailto:me@example.com",
			"/about",
			"#notes",
		])
			expect(fits(address), address).toBe(true);

		for (const address of [
			"",
			"example.com",
			"//example.com",
			"mailto:",
			"javascript:alert(1)",
			"data:text/html,x",
		])
			expect(fits(address), address).toBe(false);
	});
});

describe("imageSchema", () => {
	const image: ImageInput = {
		address: "https://example.com/a.png",
		file: null,
		alt: "",
		width: "",
	};
	const picked = (bytes: number, type: string) =>
		new File([new Uint8Array(bytes)], "a", { type });
	const trouble = (changes: Partial<ImageInput>) =>
		imageSchema
			.safeParse({ ...image, ...changes })
			.error?.issues.map((issue) => issue.path.join(".")) ?? [];

	it("reads a width as pixels, a share of the page or nothing", () => {
		const width = (text: string) =>
			imageSchema.parse({ ...image, width: text }).width;

		expect([width("500px"), width(" 500 "), width("50%")]).toEqual([
			500,
			500,
			"50%",
		]);
		expect([width(""), width("Auto")]).toEqual([null, null]);

		for (const text of ["wide", "0", "0%", "101%", "-5px", "5em"])
			expect(trouble({ width: text }), text).toEqual(["width"]);
	});

	it("needs an address or a picture", () => {
		expect(trouble({ address: "" })).toEqual(["address"]);
		expect(trouble({ address: "", file: picked(10, "image/png") })).toEqual([]);
	});

	it("refuses files that are too big or not pictures", () => {
		expect(trouble({ file: picked(700_001, "image/png") })).toEqual(["file"]);
		expect(trouble({ file: picked(10, "text/html") })).toEqual(["file"]);
	});
});
