import { z } from "zod";

export const signInSchema = z.object({
	email: z
		.string()
		.trim()
		.toLowerCase()
		.pipe(z.email("Enter your email address").max(254, "That is too long")),
	password: z
		.string()
		.min(1, "Enter your password")
		.max(128, "That is too long"),
});

export type SignInInput = z.input<typeof signInSchema>;
