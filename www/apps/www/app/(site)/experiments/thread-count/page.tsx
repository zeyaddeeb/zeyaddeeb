import { experimentMetadata } from "@/features/catalog/catalog";
import { ExperimentFrame } from "@/features/frame/experiment-frame";
import { Notes } from "@/features/threads/notes";
import { ThreadsParts } from "@/features/threads/parts";

export const metadata = experimentMetadata(
	"thread-count",
	"Six real answers from a small language model on CPUs, woven one pass at a time as a one-layer head and a copy rule guess ahead, and one chat’s trip between AWS and Google Cloud as the router prices every turn.",
);

export default function ThreadCountPage() {
	return (
		<ExperimentFrame
			id="thread-count"
			intro="My language model runs on a few CPU cores in the cloud, and every token it writes costs a pass through all four billion weights. Two guessers run ahead of it: a one-layer head trained with the model, and a rule that copies what came next the last time the same words appeared. One pass checks every guess at once and keeps only the ones that hold. Here are six real answers woven one pass per pick, so the length of each cloth is the time its answer took. The second tab follows one chat between my two servers, one on AWS and one on Google Cloud, as the router prices every turn in seconds and cents."
			aside={<Notes />}
		>
			<ThreadsParts />
		</ExperimentFrame>
	);
}
