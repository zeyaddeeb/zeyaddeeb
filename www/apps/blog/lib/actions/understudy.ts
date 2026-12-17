"use server";

import { db, eq, understudyDevice } from "@zeyaddeeb/db";
import type { Verdict } from "@zeyaddeeb/understudy";
import { revalidatePath } from "next/cache";
import { deviceForm, itemId } from "@/features/understudy/schemas";
import { hashToken, newToken } from "@/lib/understudy/device";
import { decide, reopen, unpublish } from "@/lib/understudy/store";
import { asAdmin } from "./admin";
import { fail, firstIssue, ok, type WriteResult } from "./result";

const PAGE = "/write/understudy";

export async function decideItem(
	id: string,
	decision: unknown,
): Promise<WriteResult<{ verdict: Verdict }>> {
	return asAdmin("Failed to save the decision", async () => {
		const parsedId = itemId.safeParse(id);

		if (!parsedId.success) return fail("Unknown draft");

		const outcome = await decide(parsedId.data, decision);

		if (!outcome.ok) return fail(outcome.error);

		revalidatePath(PAGE);

		return ok({ verdict: outcome.verdict });
	});
}

export async function reopenItem(id: string): Promise<WriteResult<null>> {
	return asAdmin("Failed to reopen the draft", async () => {
		const parsedId = itemId.safeParse(id);

		if (!parsedId.success) return fail("Unknown draft");

		if (!(await reopen(parsedId.data)))
			return fail("The Mac already has this decision");

		revalidatePath(PAGE);

		return ok(null);
	});
}

export async function unpublishItem(id: string): Promise<WriteResult<null>> {
	return asAdmin("Failed to take it off the public page", async () => {
		const parsedId = itemId.safeParse(id);

		if (!parsedId.success || !(await unpublish(parsedId.data)))
			return fail("Not on the public page");

		revalidatePath(PAGE);

		return ok(null);
	});
}

export async function connectDevice(
	input: unknown,
): Promise<WriteResult<{ token: string }>> {
	return asAdmin("Failed to create the device token", async () => {
		const parsed = deviceForm.safeParse(input);

		if (!parsed.success) return fail(firstIssue(parsed.error));

		const token = newToken();

		await db
			.insert(understudyDevice)
			.values({ name: parsed.data.name, tokenHash: hashToken(token) });

		revalidatePath(PAGE);

		return ok({ token });
	});
}

export async function revokeDevice(id: string): Promise<WriteResult<null>> {
	return asAdmin("Failed to revoke the device", async () => {
		await db
			.update(understudyDevice)
			.set({ revokedAt: new Date() })
			.where(eq(understudyDevice.id, id));

		revalidatePath(PAGE);

		return ok(null);
	});
}
