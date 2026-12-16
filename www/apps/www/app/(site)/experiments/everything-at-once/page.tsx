import { experimentMetadata } from "@/features/catalog/catalog";
import { ExperimentFrame } from "@/features/frame/experiment-frame";
import { OnceLab } from "@/features/once/lab";
import { Notes } from "@/features/once/notes";

export const metadata = experimentMetadata(
	"everything-at-once",
	"A quantum room with no time in it: pick a candle, a pendulum, a spinning top or a stone as your clock, drag it, and watch the rest of the room move relative to it. Then let Penrose’s gravity keep a single now.",
);

export default function EverythingAtOncePage() {
	return (
		<ExperimentFrame
			id="everything-at-once"
			intro="The Wheeler–DeWitt equation describes the quantum state of the whole universe, and there is no time in it: the universe as a whole never changes. This room is such a universe, so everything in it is happening at once. Pick any object to be your clock and drag it, and the rest of the room moves relative to it. Then switch to Penrose, whose gravity will not let the moments stay superposed."
			aside={<Notes />}
		>
			<OnceLab />
		</ExperimentFrame>
	);
}
