import { experimentMetadata } from "@/features/catalog/catalog";
import { ExperimentFrame } from "@/features/frame/experiment-frame";
import { SleeveLab } from "@/features/sleeve/lab";
import { Notes } from "@/features/sleeve/notes";

export const metadata = experimentMetadata(
	"no-sleeve",
	"An alien finds the Voyager Golden Record without its instructions. Wrap the groove into rows until the pictures hidden in it stand up, then look at what its makers left between them.",
);

export default function NoSleevePage() {
	return (
		<ExperimentFrame id="no-sleeve" aside={<Notes />}>
			<SleeveLab />
		</ExperimentFrame>
	);
}
