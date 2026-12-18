"use server";

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { type SignInInput, signInSchema } from "@/lib/sign-in-schema";
import { fail, firstIssue, ok, type WriteResult } from "./result";

const REFUSED = "Wrong email or password, or too many tries";

export async function signInWithEmail(
	input: SignInInput,
): Promise<WriteResult<void>> {
	const parsed = signInSchema.safeParse(input);

	if (!parsed.success) return fail(firstIssue(parsed.error));

	const { email, password } = parsed.data;
	const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();

	if (!adminEmail || email !== adminEmail) return fail(REFUSED);

	try {
		await auth.api.signInEmail({
			body: { email, password },
			headers: await headers(),
		});

		return ok(undefined);
	} catch {
		return fail(REFUSED);
	}
}

export async function signOutAction() {
	try {
		await auth.api.signOut({ headers: await headers() });

		return { success: true };
	} catch {
		return { error: "Failed to sign out" };
	}
}
