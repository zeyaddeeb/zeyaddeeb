import { experimentMetadata } from "@/features/catalog/catalog";
import { ExperimentFrame } from "@/features/frame/experiment-frame";
import { PiLab } from "@/features/pi/lab";
import { Notes } from "@/features/pi/notes";

export const metadata = experimentMetadata(
	"seconds-per-division",
	"A Raspberry Pi 5 emulated in the browser instruction by instruction, with a logic analyzer timebase that slows time from one second a division to a single instruction.",
);

export default function SecondsPerDivisionPage() {
	return (
		<ExperimentFrame
			id="seconds-per-division"
			intro="A Raspberry Pi 5 running a small Rust program that blinks an LED and prints over serial, emulated here one Arm instruction at a time. The knob is a logic analyzer’s timebase: at one second a division you see the blink, at a microsecond you see the write cross the PCIe link to the I/O chip, and at the bottom you read single instructions."
			aside={<Notes />}
		>
			<PiLab />
		</ExperimentFrame>
	);
}
