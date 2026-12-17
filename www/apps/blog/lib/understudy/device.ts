import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { and, db, eq, isNull, understudyDevice } from "@zeyaddeeb/db";

const PREFIX = "us_";

export function newToken(): string {
	return `${PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function hashToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

export function bearer(request: Request): string | null {
	const header = request.headers.get("authorization") ?? "";
	const match = /^Bearer (us_[A-Za-z0-9_-]{43})$/.exec(header);

	return match?.[1] ?? null;
}

export async function deviceFor(request: Request): Promise<string | null> {
	const token = bearer(request);

	if (!token) return null;

	const [device] = await db
		.update(understudyDevice)
		.set({ lastSeenAt: new Date() })
		.where(
			and(
				eq(understudyDevice.tokenHash, hashToken(token)),
				isNull(understudyDevice.revokedAt),
			),
		)
		.returning({ id: understudyDevice.id });

	return device?.id ?? null;
}
