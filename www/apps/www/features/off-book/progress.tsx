import { KINDS, type Status } from "@zeyaddeeb/understudy";
import { type ReactNode, useState } from "react";
import { ReservedText } from "@/components/reserved-text";
import type { Shelf } from "./load";
import { PanelPager } from "./pager";
import { type Page, pickQuiz, score } from "./script";
import { calendar, drafter, KIND, moment, percent } from "./words";

const VERSIONS = ["base", "serving", "candidate"] as const;

const ROLE: Record<(typeof VERSIONS)[number], string> = {
	base: "Base",
	serving: "On stage",
	candidate: "Candidate",
};

const PICKED: Record<(typeof VERSIONS)[number] | "neither", string> = {
	base: "the base model",
	serving: "the one on stage",
	candidate: "the candidate",
	neither: "none of them",
};

const LETTERS = ["A", "B"] as const;

const ASK = "Pick the one you think I edited.";

const answer = (won: boolean, mine: number) =>
	`${won ? "You got it." : "Good guess."} ${LETTERS[mine]} is my edit. The other is the original draft.`;

const ANSWERS = [
	ASK,
	...LETTERS.flatMap((_, mine) => [answer(true, mine), answer(false, mine)]),
];

function Panel({
	title,
	pager,
	wide,
	children,
}: {
	title: string;
	pager?: ReactNode;
	wide?: boolean;
	children: ReactNode;
}) {
	return (
		<div className="ob-report__panel" data-wide={wide}>
			<div className="ob-panel__head">
				<h3 className="ob-label">{title}</h3>
				{pager}
			</div>
			{children}
		</div>
	);
}

function Row({
	label,
	part,
	total,
	known,
}: {
	label: string;
	part: number;
	total: number;
	known: boolean;
}) {
	const rate = percent(total ? part / total : 0);

	return (
		<div className="ob-report__row">
			<span>{label}</span>
			<span className="ob-report__track">
				<span style={{ width: rate }} />
			</span>
			<span className="ob-report__count">
				{total ? `${part} / ${total}` : ""}
			</span>
			<strong>{total ? rate : known ? "—" : ""}</strong>
		</div>
	);
}

function Blanks({ children }: { children: string }) {
	return (
		<>
			<p className="ob-report__blank">{children}</p>
			<p className="ob-report__blank" />
		</>
	);
}

function Accepted({
	status,
	known,
}: {
	status: Status | null;
	known: boolean;
}) {
	const practice = status?.practice;

	return (
		<Panel title="Accepted as written">
			{KINDS.map((kind) => {
				const item = status?.kinds?.[kind];

				return (
					<Row
						key={kind}
						label={KIND[kind]}
						part={item?.approved ?? 0}
						total={item ? item.approved + item.edited + item.denied : 0}
						known={known}
					/>
				);
			})}
			<p className="ob-report__note">
				{!known
					? ""
					: practice && practice.proposed > 0
						? `On repeated topics, ${practice.approved} accepted unchanged, ${practice.edited} edited and ${practice.denied} sent back.`
						: "No repeated topics yet."}
			</p>
		</Panel>
	);
}

function Picks({ status, known }: { status: Status | null; known: boolean }) {
	const [page, setPage] = useState(1);
	const votes = status?.votes ?? [];
	const at = Math.min(page, Math.max(votes.length, 1));
	const vote = votes.at(-at);
	const passed = votes.filter((v) => v.choice === "neither").length;

	return (
		<Panel
			title="My blind picks"
			pager={
				vote ? (
					<PanelPager
						label={calendar(vote.date)}
						page={at}
						pages={votes.length}
						what="picks"
						onPage={setPage}
					/>
				) : null
			}
		>
			{VERSIONS.map((name) => {
				const { wins, total } = score(votes, name);

				return (
					<Row
						key={name}
						label={ROLE[name]}
						part={wins}
						total={total}
						known={known}
					/>
				);
			})}
			<p className="ob-report__pick" aria-live="polite">
				{vote
					? `I picked ${PICKED[vote.choice]}, out of ${vote.options.length}.`
					: ""}
			</p>
			<p className="ob-report__note">
				{!known
					? ""
					: vote
						? `Wins per appearance. I picked none in ${passed} of ${votes.length} rounds.`
						: "Each week I get the same question answered by different versions in random order. Results appear after my first pick."}
			</p>
		</Panel>
	);
}

function History({
	pages,
	status,
	known,
}: {
	pages: Page[];
	status: Status | null;
	known: boolean;
}) {
	const [page, setPage] = useState(1);
	const [earliest, ...later] = pages;
	const at = Math.min(page, Math.max(later.length, 1));
	const current = later.at(-at);

	return (
		<Panel
			title="Then and now"
			pager={
				current && later.length > 1 ? (
					<PanelPager
						label={`${later.length - at + 1} of ${later.length}`}
						page={at}
						pages={later.length}
						what="answers"
						onPage={setPage}
					/>
				) : null
			}
		>
			<p className="ob-report__cue">
				{status?.series?.cue ?? earliest?.cue ?? ""}
			</p>
			<p className="ob-report__ask">
				{current ? "The first draft I shared, then a later one." : ""}
			</p>
			<div className="ob-report__pair">
				{earliest && current ? (
					[earliest, current].map((p, i) => (
						<blockquote key={i === 0 ? "first" : "later"}>
							<strong>
								{moment(p.decidedAt)} · {drafter(p.model, status?.base ?? null)}
							</strong>
							{p.original}
						</blockquote>
					))
				) : (
					<Blanks>
						{known
							? "My Friday answers appear here once I share two of them."
							: ""}
					</Blanks>
				)}
			</div>
		</Panel>
	);
}

function Guess({ page }: { page: Page }) {
	const [guess, setGuess] = useState<number | null>(null);
	const [mine] = useState(() => (Math.random() < 0.5 ? 0 : 1));

	return (
		<>
			<p className="ob-report__cue">{page.cue}</p>
			<p className="ob-report__ask" aria-live="polite">
				<ReservedText
					text={guess === null ? ASK : answer(guess === mine, mine)}
					samples={ANSWERS}
				/>
			</p>
			<div className="ob-report__pair">
				{LETTERS.map((letter, i) => (
					<button
						type="button"
						key={letter}
						disabled={guess !== null}
						onClick={() => setGuess(i)}
						className="ob-report__option"
						data-right={guess !== null && mine === i}
					>
						<strong>{letter}</strong>
						<span>{mine === i ? page.revision : page.original}</span>
					</button>
				))}
			</div>
		</>
	);
}

function Quiz({ page, known }: { page: Page | undefined; known: boolean }) {
	return (
		<Panel title="Which answer did I edit?">
			{page ? (
				<Guess key={page.id} page={page} />
			) : (
				<>
					<p className="ob-report__cue" />
					<p className="ob-report__ask" />
					<div className="ob-report__pair">
						<Blanks>
							{known
								? "A draft and my edit appear here once I share one I corrected."
								: ""}
						</Blanks>
					</div>
				</>
			)}
		</Panel>
	);
}

function Lessons({ status, known }: { status: Status | null; known: boolean }) {
	const [page, setPage] = useState(1);
	const lessons = [...(status?.lessons ?? [])].sort((a, b) =>
		a.date.localeCompare(b.date),
	);
	const at = Math.min(page, Math.max(lessons.length, 1));
	const lesson = lessons.at(-at);

	return (
		<Panel
			title="Lessons I chose to share"
			wide
			pager={
				lesson ? (
					<PanelPager
						label={calendar(lesson.date)}
						page={at}
						pages={lessons.length}
						what="lessons"
						onPage={setPage}
					/>
				) : null
			}
		>
			<p className="ob-report__lesson" aria-live="polite">
				{lesson?.text ?? (known ? "Nothing shared yet." : "")}
			</p>
		</Panel>
	);
}

export function Progress({
	shelf,
	status,
	known,
	activeId = null,
}: {
	shelf: Shelf | null;
	status: Status | null;
	known: boolean;
	activeId?: string | null;
}) {
	return (
		<section className="ob-report" aria-label="Progress and comparisons">
			<Accepted status={status} known={known} />
			<Picks status={status} known={known} />
			<History pages={shelf?.history ?? []} status={status} known={known} />
			<Quiz page={pickQuiz(shelf?.leaves ?? [], activeId)} known={known} />
			<Lessons status={status} known={known} />
		</section>
	);
}
