import "server-only";

import {
	and,
	asc,
	count,
	db,
	desc,
	eq,
	inArray,
	isNotNull,
	isNull,
	sql,
	type UnderstudyItem,
	understudyDevice,
	understudyItem,
	understudyStatus,
} from "@zeyaddeeb/db";
import {
	action,
	decisionFor,
	type Proposal,
	type PublicView,
	pageCount,
	proposal,
	type Settled,
	SHOWCASE_PAGE,
	type ShowcasePage,
	type Status,
	showcaseItem,
	status,
	toolSpec,
	VERDICTS,
	validVote,
	verdictOf,
} from "@zeyaddeeb/understudy";
import { z } from "zod";

const CURRENT = "current";
const SETTLED_BATCH = 200;

function asProposal(row: UnderstudyItem): Proposal {
	return proposal.parse({
		id: row.id,
		kind: row.kind,
		title: row.title,
		context: row.context,
		tools: row.tools,
		draft: row.draft,
		model: row.model,
		createdAt: row.createdAt.toISOString(),
	});
}

export async function receive(items: Proposal[]): Promise<number> {
	const inserted = await db
		.insert(understudyItem)
		.values(
			items.map((item) => ({
				id: item.id,
				kind: item.kind,
				title: item.title,
				context: item.context,
				tools: item.tools,
				draft: item.draft,
				model: item.model,
				createdAt: new Date(item.createdAt),
			})),
		)
		.onConflictDoNothing()
		.returning({ id: understudyItem.id });

	return inserted.length;
}

export async function queue(limit: number): Promise<Proposal[]> {
	const rows = await db
		.select()
		.from(understudyItem)
		.where(isNull(understudyItem.verdict))
		.orderBy(asc(understudyItem.createdAt))
		.limit(limit);

	return rows.map(asProposal);
}

export type Awaiting = {
	id: string;
	kind: string;
	title: string;
	verdict: Settled["verdict"];
	decidedAt: string;
};

export async function awaiting(): Promise<Awaiting[]> {
	const rows = await db
		.select({
			id: understudyItem.id,
			kind: understudyItem.kind,
			title: understudyItem.title,
			verdict: understudyItem.verdict,
			decidedAt: understudyItem.decidedAt,
		})
		.from(understudyItem)
		.where(
			and(isNotNull(understudyItem.verdict), isNull(understudyItem.ackedAt)),
		)
		.orderBy(desc(understudyItem.decidedAt));

	return rows.map((row) => ({
		id: row.id,
		kind: row.kind,
		title: row.title,
		verdict: z.enum(VERDICTS).parse(row.verdict),
		decidedAt: (row.decidedAt ?? new Date()).toISOString(),
	}));
}

export type DecideOutcome =
	{ ok: true; verdict: Settled["verdict"] } | { ok: false; error: string };

export async function decide(
	id: string,
	input: unknown,
): Promise<DecideOutcome> {
	const [row] = await db
		.select()
		.from(understudyItem)
		.where(eq(understudyItem.id, id));

	if (!row) return { ok: false, error: "That draft is gone" };

	if (row.verdict) return { ok: false, error: "Already decided" };

	const tools = z.array(toolSpec).parse(row.tools);
	const draft = action.parse(row.draft);
	const parsed = decisionFor(tools).safeParse(input);

	if (!parsed.success)
		return {
			ok: false,
			error: parsed.error.issues[0]?.message ?? "Invalid decision",
		};

	const decision = parsed.data;
	if (row.model === "blind" && !validVote(asProposal(row).context, decision))
		return {
			ok: false,
			error: "Choose an available answer or reject all. Votes stay private.",
		};
	const verdict =
		row.model === "blind" && decision.verdict === "accept"
			? "approved"
			: verdictOf(decision, draft);
	const updated = await db
		.update(understudyItem)
		.set({
			verdict,
			final: decision.verdict === "accept" ? decision.final : null,
			note: decision.note,
			public: decision.public,
			decidedAt: new Date(),
		})
		.where(and(eq(understudyItem.id, id), isNull(understudyItem.verdict)))
		.returning({ id: understudyItem.id });

	if (updated.length === 0) return { ok: false, error: "Already decided" };

	return { ok: true, verdict };
}

export async function reopen(id: string): Promise<boolean> {
	const updated = await db
		.update(understudyItem)
		.set({
			verdict: null,
			final: null,
			note: null,
			public: false,
			decidedAt: null,
		})
		.where(and(eq(understudyItem.id, id), isNull(understudyItem.ackedAt)))
		.returning({ id: understudyItem.id });

	return updated.length > 0;
}

export async function settledForDevice(): Promise<Settled[]> {
	const rows = await db
		.select()
		.from(understudyItem)
		.where(
			and(isNotNull(understudyItem.verdict), isNull(understudyItem.ackedAt)),
		)
		.orderBy(asc(understudyItem.decidedAt))
		.limit(SETTLED_BATCH);

	return rows.map((row) => ({
		id: row.id,
		verdict: z.enum(VERDICTS).parse(row.verdict),
		final: row.final === null ? null : action.parse(row.final),
		note: row.note ?? "",
		public: row.public,
		decidedAt: (row.decidedAt ?? new Date()).toISOString(),
	}));
}

export async function acknowledge(ids: string[]): Promise<number> {
	return db.transaction(async (tx) => {
		const settled = and(
			inArray(understudyItem.id, ids),
			isNotNull(understudyItem.verdict),
			isNull(understudyItem.ackedAt),
		);
		const removed = await tx
			.delete(understudyItem)
			.where(and(settled, eq(understudyItem.public, false)))
			.returning({ id: understudyItem.id });
		const kept = await tx
			.update(understudyItem)
			.set({ ackedAt: new Date(), note: null })
			.where(and(settled, eq(understudyItem.public, true)))
			.returning({ id: understudyItem.id });

		return removed.length + kept.length;
	});
}

export async function putStatus(snapshot: Status): Promise<void> {
	await db
		.insert(understudyStatus)
		.values({ id: CURRENT, snapshot, updatedAt: new Date() })
		.onConflictDoUpdate({
			target: understudyStatus.id,
			set: { snapshot, updatedAt: new Date() },
		});
}

export async function currentStatus(): Promise<Status | null> {
	const [row] = await db
		.select()
		.from(understudyStatus)
		.where(eq(understudyStatus.id, CURRENT));

	if (!row) return null;

	const parsed = status.safeParse(row.snapshot);

	return parsed.success ? parsed.data : null;
}

const shown = () =>
	and(
		eq(understudyItem.public, true),
		inArray(understudyItem.verdict, ["approved", "edited"]),
	);

export async function showcase(
	page: number,
	size: number,
): Promise<ShowcasePage> {
	const [{ total }] = await db
		.select({ total: count() })
		.from(understudyItem)
		.where(shown());
	const pages = pageCount(total, size);
	const at = Math.min(Math.max(1, page), pages);
	const rows = await db
		.select()
		.from(understudyItem)
		.where(shown())
		.orderBy(desc(understudyItem.decidedAt), desc(understudyItem.id))
		.limit(size)
		.offset((at - 1) * size);

	const items = rows.flatMap((row) => {
		const parsed = showcaseItem.safeParse({
			id: row.id,
			kind: row.kind,
			title: row.title,
			context: row.context,
			draft: row.draft,
			final: row.final,
			verdict: row.verdict,
			model: row.model,
			decidedAt: row.decidedAt?.toISOString(),
		});

		return parsed.success ? [parsed.data] : [];
	});

	return { items, page: at, pages, total };
}

export async function unpublish(id: string): Promise<boolean> {
	return db.transaction(async (tx) => {
		const [row] = await tx
			.select({ ackedAt: understudyItem.ackedAt })
			.from(understudyItem)
			.where(and(eq(understudyItem.id, id), eq(understudyItem.public, true)));

		if (!row) return false;

		if (row.ackedAt) {
			await tx.delete(understudyItem).where(eq(understudyItem.id, id));
		} else {
			await tx
				.update(understudyItem)
				.set({ public: false })
				.where(eq(understudyItem.id, id));
		}

		return true;
	});
}

async function history(series: NonNullable<Status["series"]>) {
	const repeats = () =>
		db
			.select()
			.from(understudyItem)
			.where(
				and(
					shown(),
					eq(understudyItem.title, series.title),
					eq(understudyItem.kind, "reply"),
					sql`${understudyItem.context} @> ${JSON.stringify([{ role: "user", content: series.cue }])}::jsonb`,
				),
			);
	const [[first], recent] = await Promise.all([
		repeats().orderBy(asc(understudyItem.createdAt)).limit(1),
		repeats().orderBy(desc(understudyItem.createdAt)).limit(15),
	]);
	const rows = recent.reverse();
	if (first && !rows.some((row) => row.id === first.id)) rows.unshift(first);
	return rows.flatMap((row) => {
		const parsed = showcaseItem.safeParse({
			...row,
			decidedAt: row.decidedAt?.toISOString(),
		});

		return parsed.success ? [parsed.data] : [];
	});
}

export async function publicView(page: number): Promise<PublicView> {
	const reading = currentStatus();
	const [current, items, repeats] = await Promise.all([
		reading,
		showcase(page, SHOWCASE_PAGE),
		reading.then((report) => (report?.series ? history(report.series) : [])),
	]);

	return { status: current, showcase: items, history: repeats };
}

export type DeviceRow = {
	id: string;
	name: string;
	createdAt: string;
	lastSeenAt: string | null;
};

export async function devices(): Promise<DeviceRow[]> {
	const rows = await db
		.select()
		.from(understudyDevice)
		.where(isNull(understudyDevice.revokedAt))
		.orderBy(asc(understudyDevice.createdAt));

	return rows.map((row) => ({
		id: row.id,
		name: row.name,
		createdAt: row.createdAt.toISOString(),
		lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
	}));
}
