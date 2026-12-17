import { experimentMetadata } from "@/features/catalog/catalog";
import { ExperimentFrame } from "@/features/frame/experiment-frame";
import { OffBook } from "@/features/off-book/book";
import { Notes } from "@/features/off-book/notes";

export const metadata = experimentMetadata(
	"off-book",
	"A language model learning one person’s lines, shown as a stage manager’s prompt book: each night’s drafts with the corrections marked, how much ink they needed, and which training runs were allowed on stage.",
);

export default function OffBookPage() {
	return (
		<ExperimentFrame
			id="off-book"
			intro="An understudy learns the lead’s lines. This one is a language model learning mine. Every night it drafts a few things I might be asked, and every morning I accept, correct or send back each one. This is the prompt book: the drafts with my marks on them, how much ink each night took, and which training runs earned a place on stage."
			aside={<Notes />}
		>
			<OffBook />
		</ExperimentFrame>
	);
}
