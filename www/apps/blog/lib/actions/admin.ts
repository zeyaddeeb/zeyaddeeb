import "server-only";

import { getSession, isAdmin } from "@/lib/session";
import { fail, isUniqueViolation, type WriteResult } from "./result";

export async function asAdmin<T>(
	failure: string,
	run: (adminId: string) => Promise<WriteResult<T>>,
	duplicate?: string,
): Promise<WriteResult<T>> {
	if (!process.env.ADMIN_ID) return fail("Server misconfigured");

	const session = await getSession();

	if (!session?.user) return fail("Unauthorized: Please sign in");

	if (!isAdmin(session.user))
		return fail("Forbidden: Only the admin can write");

	try {
		return await run(session.user.id);
	} catch (error) {
		console.error(`${failure}:`, error);

		if (duplicate && isUniqueViolation(error)) return fail(duplicate);

		return fail(failure);
	}
}
