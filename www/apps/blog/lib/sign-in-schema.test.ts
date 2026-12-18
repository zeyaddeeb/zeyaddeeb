import { describe, expect, it } from "vitest";
import { signInSchema } from "./sign-in-schema";

describe("signInSchema", () => {
	it("tidies the email and leaves the password alone", () => {
		expect(
			signInSchema.parse({ email: " Me@Example.COM ", password: " a B " }),
		).toEqual({ email: "me@example.com", password: " a B " });
	});

	it("names the field that is wrong", () => {
		const trouble = (email: string, password: string) =>
			signInSchema
				.safeParse({ email, password })
				.error?.issues.map((issue) => issue.path.join(".")) ?? [];

		expect(trouble("", "")).toEqual(["email", "password"]);
		expect(trouble("me@", "x")).toEqual(["email"]);
		expect(trouble("me@example.com", "x".repeat(129))).toEqual(["password"]);
	});
});
