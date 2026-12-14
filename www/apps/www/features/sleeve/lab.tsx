"use client";

import {
	Activity,
	Suspense,
	useEffect,
	useState,
	useSyncExternalStore,
} from "react";
import { Caliper } from "./caliper";
import { Deck, initial } from "./deck";
import { Disc } from "./disc";
import { loadSky } from "./first";
import { loadGroove } from "./groove";
import { bands } from "./groove-data";
import { Ledger } from "./ledger";
import { Picture } from "./picture";
import { bandName, say } from "./say";
import { StopsView } from "./stops-view";
import { Transport } from "./transport";
import { Wheel } from "./wheel";
import "./sleeve.css";
import "./look.css";
import "./stops.css";
import "./phone.css";

type View = "pictures" | "stops";
type Slot = "disc" | "ledger";

const VIEWS: { id: View; name: string }[] = [
	{ id: "pictures", name: "The groove" },
	{ id: "stops", name: "Between pictures" },
];

const SLOTS: { id: Slot; name: string }[] = [
	{ id: "disc", name: "The disc" },
	{ id: "ledger", name: "What it tells you" },
];

export function SleeveLab() {
	const [deck] = useState(() => new Deck());
	const state = useSyncExternalStore(deck.subscribe, deck.read, () => initial);
	const [view, setView] = useState<View>("pictures");
	const [slot, setSlot] = useState<Slot>("disc");
	const [before, setBefore] = useState<string | null>(null);

	useEffect(() => deck.open(), [deck]);

	useEffect(() => {
		const stop = new AbortController();

		Promise.all([
			loadGroove(stop.signal).catch(() => null),
			loadSky(stop.signal).catch(() => null),
		]).then(([groove, sky]) => {
			if (!stop.signal.aborted) deck.load(groove, sky);
		});

		return () => stop.abort();
	}, [deck]);

	return (
		<div className="ns" data-view={view} data-slot={slot}>
			<div className="ns-side">
				<fieldset className="ns-slots">
					<legend className="sr-only">Panel</legend>
					{SLOTS.map(({ id, name }) => (
						<button
							key={id}
							type="button"
							className="ns-tab"
							aria-pressed={slot === id}
							onClick={() => setSlot(id)}
						>
							{name}
						</button>
					))}
				</fieldset>
				<div className="ns-player">
					<Disc deck={deck} state={state} />
					<Transport deck={deck} state={state} />
				</div>
				<Ledger
					deck={deck}
					state={state}
					before={before}
					onSleeve={(_, note) => setBefore(note)}
				/>
			</div>
			<div className="ns-main">
				<fieldset className="ns-views">
					<legend className="sr-only">View</legend>
					{VIEWS.map(({ id, name }) => (
						<button
							key={id}
							type="button"
							className="ns-tab"
							aria-pressed={view === id}
							onClick={() => setView(id)}
						>
							{name}
						</button>
					))}
				</fieldset>
				<Activity mode={view === "pictures" ? "visible" : "hidden"}>
					<div className="ns-groove">
						<fieldset className="ns-bands">
							<legend className="sr-only">Stretch of the groove</legend>
							{bands.map((band, i) => (
								<button
									key={band.start}
									type="button"
									className="ns-band"
									aria-pressed={state.band === i}
									data-found={state.found.includes(i) || undefined}
									onClick={() => deck.drop(i)}
								>
									{bandName(i)}
								</button>
							))}
						</fieldset>
						<Picture deck={deck} state={state} />
						<p className="ns-say" aria-live="polite">
							{say(state)}
						</p>
						<Caliper deck={deck} />
						<Wheel deck={deck} />
						<div className="ns-tools">
							<button
								type="button"
								className="ns-button"
								disabled={!state.ready}
								onClick={() => deck.askSolver()}
							>
								Let the solver try
							</button>
							<button
								type="button"
								className="ns-button"
								onClick={() => deck.setMirrored(!state.mirrored)}
							>
								Flip left and right
							</button>
							<button
								type="button"
								className="ns-button"
								onClick={() => deck.setInverted(!state.inverted)}
							>
								Swap light and dark
							</button>
						</div>
					</div>
				</Activity>
				<Activity mode={view === "stops" ? "visible" : "hidden"}>
					<Suspense fallback={<div className="ns-stops" />}>
						<StopsView />
					</Suspense>
				</Activity>
			</div>
		</div>
	);
}
