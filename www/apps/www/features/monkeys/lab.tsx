"use client";

import {
	Activity,
	useDeferredValue,
	useEffect,
	useEffectEvent,
	useMemo,
	useRef,
	useState,
} from "react";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import { useWasm } from "@/lib/hooks/use-wasm";
import { TOTAL } from "./facts";
import { type Digit, MAX_DIGITS } from "./keys";
import { ListPanel } from "./list";
import { judge, show, useList } from "./list-store";
import {
	counted,
	EMPTY_TALLY,
	nextSheet,
	SHEET_DIGITS,
	seeded,
	strike,
	type Tally,
	type Verdict,
} from "./monkey";
import { SPAN } from "./protocol";
import { BLANK_READING, type Reading } from "./reading";
import { type Request, type Struck, TypePanel } from "./typewriter";
import "./monkeys.css";
import "./phone.css";

const MONKEY_MS = 90;
const HOLD_MS = 1100;
const RUNAWAY = SHEET_DIGITS + 24;

type Tab = "list" | "type";

const TABS: { tab: Tab; label: string }[] = [
	{ tab: "list", label: "Turing’s list" },
	{ tab: "type", label: "Typewriter" },
];

const firstFor = (focus: number) =>
	Math.min(Math.max(1, focus - Math.floor(SPAN / 2)), TOTAL - SPAN + 1);

export function MonkeysLab() {
	const { wasm } = useWasm();
	const list = useList();
	const phone = useMediaQuery("(max-width: 760px)");
	const [tab, setTab] = useState<Tab>("list");
	const [digits, setDigits] = useState("");
	const [focus, setFocus] = useState(1);
	const [monkey, setMonkey] = useState(false);
	const [tally, setTally] = useState<Tally>(EMPTY_TALLY);
	const [struck, setStruck] = useState<Struck | null>(null);
	const random = useRef(seeded(Date.now()));
	const busy = useRef(false);
	const hold = useRef<ReturnType<typeof setTimeout> | null>(null);

	const reading = useMemo<Reading>(
		() =>
			wasm ? (JSON.parse(wasm.monkeys_read(digits)) as Reading) : BLANK_READING,
		[wasm, digits],
	);

	const request = useMemo<Request>(
		() => ({
			digits,
			reading,
			promise: reading.machine ? judge(digits) : null,
		}),
		[digits, reading],
	);
	const shown = useDeferredValue(request);

	const first = firstFor(focus);

	useEffect(() => {
		show(first);
	}, [first]);

	useEffect(() => {
		if (!request.promise) return;
		let live = true;
		request.promise.then(
			(j) => {
				if (live && j.verdict === "satisfactory" && j.below !== null) {
					setFocus(Number(j.below) + 1);
				}
			},
			() => {},
		);
		return () => {
			live = false;
		};
	}, [request]);

	const settle = (verdict: Verdict, row: number | null, length: number) => {
		setTally((t) => counted(t, verdict, row));
		const fresh = nextSheet(verdict, length);
		hold.current = setTimeout(() => {
			if (fresh) setDigits("");
			busy.current = false;
		}, HOLD_MS);
	};

	const tick = useEffectEvent(() => {
		if (busy.current || !wasm) return;
		const digit = strike(random.current);
		const landed = reading.allowed.includes(digit);
		setStruck({ digit, landed, at: tally.presses });
		setTally((t) => ({
			...t,
			presses: t.presses + 1,
			jammed: t.jammed + (landed ? 0 : 1),
		}));
		if (!landed) return;

		const next = digits + digit;
		if (next.length >= RUNAWAY) {
			setDigits("");
			return;
		}
		setDigits(next);
		if (digit !== "7") return;

		const after = JSON.parse(wasm.monkeys_read(next)) as Reading;
		if (!after.complete) return;
		busy.current = true;
		if (!after.machine) {
			settle("clash", null, next.length);
			return;
		}
		judge(next).then(
			(j) =>
				settle(
					j.verdict,
					j.verdict === "satisfactory" && j.below !== null
						? Number(j.below) + 1
						: null,
					next.length,
				),
			() => {
				busy.current = false;
			},
		);
	});

	useEffect(() => {
		if (!monkey) return;
		const id = setInterval(tick, MONKEY_MS);
		return () => {
			clearInterval(id);
			if (hold.current) clearTimeout(hold.current);
			busy.current = false;
			setStruck(null);
		};
	}, [monkey]);

	const type = (digit: Digit) =>
		setDigits((d) => (d.length < MAX_DIGITS ? d + digit : d));

	const load = (next: string) => {
		setMonkey(false);
		setDigits(next);
	};

	return (
		<div className="mk" data-tab={tab}>
			<nav className="mk-tabs" aria-label="View">
				{TABS.map((t) => (
					<button
						key={t.tab}
						type="button"
						className="mk-tabs__tab"
						aria-pressed={tab === t.tab}
						onClick={() => setTab(t.tab)}
					>
						{t.label}
					</button>
				))}
			</nav>

			<Activity mode={phone && tab !== "list" ? "hidden" : "visible"}>
				<ListPanel
					list={list}
					focus={focus}
					onFocus={setFocus}
					onPick={(d) => load(d)}
				/>
			</Activity>

			<Activity mode={phone && tab !== "type" ? "hidden" : "visible"}>
				<TypePanel
					reading={reading}
					request={shown}
					stale={shown !== request}
					ready={Boolean(wasm)}
					struck={struck}
					monkey={monkey}
					tally={tally}
					onKey={type}
					onBack={() => setDigits((d) => d.slice(0, -1))}
					onClear={() => setDigits("")}
					onLoad={load}
					onMonkey={() => setMonkey((m) => !m)}
				/>
			</Activity>
		</div>
	);
}
