import type { Deck, Snapshot } from "./deck";
import { wrongs } from "./say";

const rows = ({ found, first }: Snapshot) => {
	const clue = first === "sky" ? "See picture 1" : "See picture 2";

	return [
		{
			name: "Row length",
			groove: found.length ? "Yes" : "Not yet",
			sleeve: "8.3 ms",
		},
		{ name: "Which way to play", groove: "Probably", sleeve: "Edge inward" },
		{ name: "How fast", groove: "Not from this", sleeve: "3.6 s a turn" },
		{ name: "Left from right", groove: clue, sleeve: "Left to right" },
		{ name: "Light from dark", groove: clue, sleeve: "Doesn’t say" },
	];
};

interface LedgerProps {
	deck: Deck;
	state: Snapshot;
	before: string | null;
	onSleeve: (on: boolean, before: string | null) => void;
}

export function Ledger({ deck, state, before, onSleeve }: LedgerProps) {
	const { sleeved } = state;

	const flip = () => {
		onSleeve(!sleeved, sleeved ? null : wrongs(state));
		deck.setSleeved(!sleeved);
	};

	return (
		<div className="ns-ledger">
			<h2 className="ns-label">
				{sleeved ? "What the sleeve says" : "What the groove tells you"}
			</h2>
			<dl className="ns-ledger__rows">
				{rows(state).map(({ name, groove, sleeve }) => (
					<div key={name} className="ns-ledger__row">
						<dt>{name}</dt>
						<dd data-sleeve={sleeved || undefined}>
							{sleeved ? sleeve : groove}
						</dd>
					</div>
				))}
			</dl>
			<p className="ns-ledger__note" aria-live="polite">
				{before ?? "The instructions were on the sleeve, and it’s gone."}
			</p>
			<button type="button" className="ns-button" onClick={flip}>
				{sleeved ? "Take the sleeve off" : "Put the sleeve back"}
			</button>
		</div>
	);
}
