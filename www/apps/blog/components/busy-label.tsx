interface BusyLabelProps {
	busy: boolean;
	idle: string;
	working: string;
}

export function BusyLabel({ busy, idle, working }: BusyLabelProps) {
	return (
		<span className="grid">
			<span className={`[grid-area:1/1] ${busy ? "invisible" : ""}`}>
				{idle}
			</span>
			<span className={`[grid-area:1/1] ${busy ? "" : "invisible"}`}>
				{working}
			</span>
		</span>
	);
}
