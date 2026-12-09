import { experimentMetadata } from "@/features/catalog/catalog";
import { ExperimentFrame } from "@/features/frame/experiment-frame";
import { MonkeysLab } from "@/features/monkeys/lab";
import { Notes } from "@/features/monkeys/notes";

export const metadata = experimentMetadata(
	"what-the-monkeys-cant-type",
	"Turing’s 1936 list of every machine that prints forever, computed in order with a proof for each row, and the diagonal sequence that no machine a monkey could type will ever print.",
);

export default function WhatTheMonkeysCantTypePage() {
	return (
		<ExperimentFrame
			id="what-the-monkeys-cant-type"
			intro="In 1936 Turing numbered every machine that prints an endless string of 0s and 1s, put the numbers in order, and flipped the diagonal to get a sequence no machine prints. Here is that list, computed: two billion rows, each with a proof, and Turing’s own first machine at row 1,989,134,199. Type a number, or let a monkey try."
			aside={<Notes />}
		>
			<MonkeysLab />
		</ExperimentFrame>
	);
}
