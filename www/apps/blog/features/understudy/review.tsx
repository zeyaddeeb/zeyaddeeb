"use client";

import type {
	Proposal,
	ShowcasePage,
	Status,
	Verdict,
} from "@zeyaddeeb/understudy";
import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { PageHeader, type WriterUser } from "@/features/write/form-layout";
import {
	decideItem,
	reopenItem,
	unpublishItem,
} from "@/lib/actions/understudy";
import type { Awaiting, DeviceRow } from "@/lib/understudy/store";
import { Devices } from "./devices";
import {
	type DecisionInput,
	type DecisionOutput,
	type Failure,
	ItemForm,
} from "./item-form";
import { Ago } from "./time";

const VERDICT_LABEL: Record<Verdict, string> = {
	approved: "Approved",
	edited: "Edited",
	denied: "Denied",
};

interface ReviewProps {
	user: WriterUser;
	items: Proposal[];
	decided: Awaiting[];
	published: ShowcasePage;
	devices: DeviceRow[];
	status: Status | null;
}

export function Review({
	user,
	items,
	decided,
	published,
	devices,
	status,
}: ReviewProps) {
	const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
	const [hidden, hide] = useOptimistic(
		gone,
		(previous: ReadonlySet<string>, id: string) => new Set(previous).add(id),
	);
	const [selected, setSelected] = useState<string | null>(null);
	const [shown, show] = useOptimistic(selected);
	const [failure, setFailure] = useState<Failure | null>(null);
	const [, startTransition] = useTransition();
	const open = items.filter((item) => !hidden.has(item.id));
	const current = open.find((item) => item.id === shown) ?? open[0] ?? null;

	const decide = (
		item: Proposal,
		values: DecisionOutput,
		input: DecisionInput,
	) => {
		const index = open.findIndex((entry) => entry.id === item.id);
		const next = open[index + 1] ?? open[index - 1] ?? null;

		startTransition(async () => {
			hide(item.id);
			show(next?.id ?? null);
			setFailure(null);

			const result = await decideItem(item.id, values);

			startTransition(() => {
				if (result.success) {
					setGone((previous) => new Set(previous).add(item.id));
					setSelected(next?.id ?? null);
				} else {
					setSelected(item.id);
					setFailure({ id: item.id, message: result.error, values: input });
				}
			});
		});
	};

	const machine =
		devices
			.filter((device) => device.lastSeenAt !== null)
			.sort((a, b) => (a.lastSeenAt ?? "").localeCompare(b.lastSeenAt ?? ""))
			.at(-1) ?? devices[0];
	const machineName = machine?.name ?? "magenta";
	const lastSeen = machine?.lastSeenAt ?? null;

	return (
		<main className="min-h-screen bg-neutral-950 px-6 py-12 text-white">
			<div className="mx-auto max-w-6xl">
				<PageHeader
					title="Understudy"
					user={user}
					actions={
						<Link
							href="/write/dashboard"
							className="text-sm text-neutral-400 transition-colors hover:text-white"
						>
							Dashboard
						</Link>
					}
				/>

				<StatusStrip
					status={status}
					machine={machineName}
					lastSeen={lastSeen}
					queued={open.length}
					waiting={decided.length}
				/>

				{current ? (
					<div className="mt-10 grid gap-10 md:grid-cols-[13rem_minmax(0,1fr)]">
						<nav aria-label="Drafts to review">
							<ol className="space-y-1">
								{open.map((item, index) => (
									<li key={item.id}>
										<button
											type="button"
											onClick={() => setSelected(item.id)}
											aria-current={item.id === current.id || undefined}
											className="w-full rounded-lg px-3 py-2 text-left transition-colors hover:bg-neutral-900 aria-current:bg-neutral-900"
										>
											<span className="block text-xs tabular-nums text-neutral-500">
												{index + 1} · {item.kind}
											</span>
											<span className="line-clamp-2 text-sm text-neutral-200">
												{item.title}
											</span>
										</button>
									</li>
								))}
							</ol>
						</nav>
						<ItemForm
							key={current.id}
							item={current}
							restore={failure?.id === current.id ? failure : null}
							onDecide={(values, input) => decide(current, values, input)}
						/>
					</div>
				) : (
					<p className="mt-10 rounded-lg border border-neutral-800 px-5 py-8 text-neutral-400">
						Nothing to review. {machineName} drafts a new batch each night,
						after it trains on your decisions.
					</p>
				)}

				<div className="mt-16 grid gap-12 md:grid-cols-2">
					<Decided
						items={decided}
						machine={machineName}
						onReopened={(id) =>
							setGone((previous) => {
								const next = new Set(previous);
								next.delete(id);
								return next;
							})
						}
					/>
					<Published published={published} />
				</div>

				<Devices devices={devices} />
			</div>
		</main>
	);
}

function StatusStrip({
	status,
	machine,
	lastSeen,
	queued,
	waiting,
}: {
	status: Status | null;
	machine: string;
	lastSeen: string | null;
	queued: number;
	waiting: number;
}) {
	const last = status?.runs.at(-1);

	return (
		<dl className="grid gap-x-8 gap-y-4 rounded-lg border border-neutral-800 px-5 py-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
			<div>
				<dt className="text-xs text-neutral-500">{machine}</dt>
				<dd className="text-neutral-200">
					{lastSeen ? (
						<>
							last heard from <Ago at={lastSeen} />
						</>
					) : (
						"not connected yet"
					)}
				</dd>
			</div>
			<div>
				<dt className="text-xs text-neutral-500">Serving</dt>
				<dd className="truncate text-neutral-200">
					{status ? (status.serving ?? `${status.base}, untrained`) : "unknown"}
				</dd>
			</div>
			<div>
				<dt className="text-xs text-neutral-500">Training</dt>
				<dd className="text-neutral-200">
					{status?.training
						? `${status.training.phase}, step ${status.training.step} of ${status.training.iters}`
						: last
							? last.promoted
								? "last run passed and went live"
								: `last run held back: ${last.reasons[0] ?? "no gain"}`
							: "no run yet"}
				</dd>
			</div>
			<div>
				<dt className="text-xs text-neutral-500">Queue</dt>
				<dd className="tabular-nums text-neutral-200">
					{queued} to review, {waiting} waiting for {machine}
				</dd>
			</div>
		</dl>
	);
}

function Decided({
	items,
	machine,
	onReopened,
}: {
	items: Awaiting[];
	machine: string;
	onReopened: (id: string) => void;
}) {
	const [pending, startTransition] = useTransition();
	const [error, setError] = useState<string | null>(null);

	return (
		<section aria-labelledby="decided-heading">
			<h2 id="decided-heading" className="mb-1 text-lg font-semibold">
				Waiting for {machine}
			</h2>
			<p className="mb-4 text-sm text-neutral-500">
				Decided here, not yet collected. You can still take one back.
			</p>
			{items.length === 0 ? (
				<p className="text-sm text-neutral-500">Nothing waiting.</p>
			) : (
				<ul className="divide-y divide-neutral-800 border-y border-neutral-800">
					{items.map((item) => (
						<li
							key={item.id}
							className="flex items-center gap-3 py-2.5 text-sm"
						>
							<span className="w-16 shrink-0 text-xs text-neutral-500">
								{VERDICT_LABEL[item.verdict]}
							</span>
							<span className="flex-1 truncate">{item.title}</span>
							<button
								type="button"
								disabled={pending}
								onClick={() =>
									startTransition(async () => {
										const result = await reopenItem(item.id);

										if (result.success) {
											setError(null);
											onReopened(item.id);
										} else setError(result.error);
									})
								}
								className="text-xs text-neutral-400 transition-colors hover:text-white disabled:opacity-50"
							>
								Take back
							</button>
						</li>
					))}
				</ul>
			)}
			<p role="alert" className="min-h-5 pt-2 text-xs text-red-400">
				{error ?? ""}
			</p>
		</section>
	);
}

const pageHref = (page: number) =>
	page > 1 ? `/write/understudy?page=${page}` : "/write/understudy";

const pagerClass =
	"border border-neutral-800 px-3 py-1.5 text-xs text-neutral-400 transition-colors hover:border-neutral-500 hover:text-white";

function PublishedPager({ page, pages }: { page: number; pages: number }) {
	const step = (next: number, rel: "prev" | "next", label: string) =>
		next >= 1 && next <= pages ? (
			<Link
				href={pageHref(next)}
				rel={rel}
				scroll={false}
				className={pagerClass}
			>
				{label}
			</Link>
		) : (
			<span aria-disabled="true" className={`${pagerClass} opacity-40`}>
				{label}
			</span>
		);

	return (
		<nav
			aria-label="Public items, pages"
			className="mt-3 flex items-center justify-between gap-3"
		>
			{step(page - 1, "prev", "Newer")}
			<span className="text-xs text-neutral-500">
				Page {page} of {pages}
			</span>
			{step(page + 1, "next", "Older")}
		</nav>
	);
}

function Published({ published }: { published: ShowcasePage }) {
	const [pending, startTransition] = useTransition();
	const [error, setError] = useState<string | null>(null);
	const { items, page, pages, total } = published;

	return (
		<section aria-labelledby="published-heading">
			<h2 id="published-heading" className="mb-1 text-lg font-semibold">
				On the public page
			</h2>
			<p className="mb-4 text-sm text-neutral-500">
				Only what you switched on. Removing one deletes it from the site.
				{total > 0 ? ` ${total} in all.` : ""}
			</p>
			{items.length === 0 ? (
				<p className="text-sm text-neutral-500">Nothing public yet.</p>
			) : (
				<ul className="divide-y divide-neutral-800 border-y border-neutral-800">
					{items.map((item) => (
						<li
							key={item.id}
							className="flex items-center gap-3 py-2.5 text-sm"
						>
							<span className="flex-1 truncate">{item.title}</span>
							<button
								type="button"
								disabled={pending}
								onClick={() =>
									startTransition(async () => {
										const result = await unpublishItem(item.id);

										setError(result.success ? null : result.error);
									})
								}
								className="text-xs text-neutral-400 transition-colors hover:text-white disabled:opacity-50"
							>
								Remove
							</button>
						</li>
					))}
				</ul>
			)}
			{pages > 1 ? <PublishedPager page={page} pages={pages} /> : null}
			<p role="alert" className="min-h-5 pt-2 text-xs text-red-400">
				{error ?? ""}
			</p>
		</section>
	);
}
