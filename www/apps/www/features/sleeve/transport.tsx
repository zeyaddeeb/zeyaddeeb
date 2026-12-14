import { type Deck, type Snapshot, SPEEDS } from "./deck";

const SPOKEN = { 0.5: "Half speed", 1: "Speed one", 2: "Double speed" };
const SHOWN = { 0.5: "½×", 1: "1×", 2: "2×" };

export function Transport({ deck, state }: { deck: Deck; state: Snapshot }) {
	return (
		<div className="ns-transport">
			<button
				type="button"
				className="ns-button ns-button--play"
				aria-label={state.playing ? "Pause" : "Play"}
				disabled={!state.ready}
				onClick={() => deck.play()}
			>
				<svg viewBox="0 0 16 16" aria-hidden="true">
					{state.playing ? (
						<path d="M4 3h3v10H4zM9 3h3v10H9z" />
					) : (
						<path d="M4.5 2.5v11L13.5 8z" />
					)}
				</svg>
			</button>
			<fieldset className="ns-group">
				<legend className="sr-only">Speed</legend>
				{SPEEDS.map((speed) => (
					<button
						key={speed}
						type="button"
						className="ns-button"
						aria-label={SPOKEN[speed]}
						aria-pressed={state.speed === speed}
						onClick={() => deck.setSpeed(speed)}
					>
						{SHOWN[speed]}
					</button>
				))}
			</fieldset>
			<button
				type="button"
				className="ns-button ns-button--sound"
				aria-label="Sound"
				aria-pressed={state.sound}
				onClick={() => deck.setSound(!state.sound)}
			>
				<svg viewBox="0 0 16 16" aria-hidden="true">
					<path d="M2 6h3l4-3.5v11L5 10H2z" />
					{state.sound ? (
						<path
							className="ns-button__line"
							d="M11 5.5a3.6 3.6 0 0 1 0 5M12.8 3.6a6.2 6.2 0 0 1 0 8.8"
						/>
					) : (
						<path className="ns-button__line" d="m11 6 4 4m0-4-4 4" />
					)}
				</svg>
			</button>
		</div>
	);
}
