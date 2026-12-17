import "server-only";

import type { z } from "zod";
import { deviceFor } from "./device";

const MAX_BODY = 2_000_000;
const PRIVATE = { "Cache-Control": "no-store" };

export function problem(status: number, error: string): Response {
	return Response.json({ error }, { status, headers: PRIVATE });
}

export function reply(data: unknown): Response {
	return Response.json(data, { headers: PRIVATE });
}

export async function asDevice(
	request: Request,
	run: () => Promise<Response>,
): Promise<Response> {
	try {
		if (!(await deviceFor(request)))
			return problem(401, "Unknown or revoked device token");

		return await run();
	} catch (error) {
		console.error("understudy device route:", error);

		return problem(500, "Server error");
	}
}

export async function parseBody<T extends z.ZodType>(
	request: Request,
	schema: T,
): Promise<{ data: z.infer<T> } | { error: Response }> {
	if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY)
		return { error: problem(413, "Body too large") };

	const text = await request.text();

	if (text.length > MAX_BODY) return { error: problem(413, "Body too large") };

	let json: unknown;

	try {
		json = JSON.parse(text);
	} catch {
		return { error: problem(400, "Body is not JSON") };
	}

	const parsed = schema.safeParse(json);

	if (!parsed.success) {
		const issue = parsed.error.issues[0];
		const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";

		return { error: problem(400, `${where}${issue?.message ?? "Invalid"}`) };
	}

	return { data: parsed.data };
}
