import { Note } from "@/features/frame/note";
import { Out } from "@/features/frame/out";
import { BOARD_MODEL } from "./board-model";
import { GUEST_FACTS, MEASURED, MODEL, REFEREES, thousands } from "./facts";

const SOURCES = [
	{
		href: "https://datasheets.raspberrypi.com/rp1/rp1-peripherals.pdf",
		text: "Raspberry Pi, RP1 peripherals datasheet: PCIe latency, GPIO, RIO, pads and UART registers",
	},
	{
		href: "https://datasheets.raspberrypi.com/rpi5/raspberry-pi-5-mechanical-drawing.pdf",
		text: "Raspberry Pi, Raspberry Pi 5 mechanical drawing",
	},
	{
		href: BOARD_MODEL.source,
		text: "Raspberry Pi, Raspberry Pi 5 STEP model, MIT license (the board on this page)",
	},
	{
		href: "https://github.com/kovacsv/occt-import-js",
		text: "Viktor Kovacs, occt-import-js: OpenCascade compiled to WebAssembly",
	},
	{
		href: "https://www.raspberrypi.com/documentation/computers/processors.html#bcm2712",
		text: "Raspberry Pi documentation, BCM2712: cores, clocks and caches",
	},
	{
		href: "https://www.raspberrypi.com/documentation/computers/config_txt.html#kernel",
		text: "Raspberry Pi documentation, config.txt boot options",
	},
	{
		href: "https://github.com/ARM-software/arm-trusted-firmware/blob/master/docs/plat/rpi5.rst",
		text: "Trusted Firmware-A, Raspberry Pi 5 platform: BL31, EL2 entry and PSCI",
	},
	{
		href: "https://github.com/raspberrypi/linux/blob/HEAD/arch/arm64/boot/dts/broadcom/bcm2712-rpi-5-b.dts",
		text: "Raspberry Pi Linux device tree for the Pi 5: LEDs, RP1 and cache geometry",
	},
	{
		href: "https://github.com/raspberrypi/rpi-eeprom/issues/672",
		text: "rpi-eeprom issue 672, a full BCM2712 bootloader log on a Compute Module 5",
	},
	{
		href: "https://forums.raspberrypi.com/viewtopic.php?t=356922&start=1200",
		text: "Raspberry Pi forums, a Raspberry Pi engineer on RP1 toggle rates and RIO pacing",
	},
	{
		href: "https://github.com/hzeller/rpi-gpio-dma-demo",
		text: "Henner Zeller, rpi-gpio-dma-demo: register toggle rates on Pi 4 and Pi 5",
	},
	{
		href: "https://github.com/ThomasKaiser/sbc-bench",
		text: "Thomas Kaiser, sbc-bench: measured Pi 5 clocks and memory latency",
	},
	{
		href: "https://github.com/rsta2/circle",
		text: "Rene Stange, Circle: a bare-metal C++ environment that runs on the Pi 5",
	},
	{
		href: "https://developer.arm.com/documentation/ddi0487/latest",
		text: "Arm, Architecture Reference Manual for A-profile, the instruction set",
	},
	{
		href: "https://llvm.org/docs/CommandGuide/llvm-objdump.html",
		text: "LLVM, llvm-objdump, the decoder referee",
	},
];

export function Notes() {
	const d = REFEREES.decode;
	const n = REFEREES.native;
	const cycle = (1e12 / MODEL.cpuHz).toFixed(0);
	const event = ((MODEL.eventStreamCounts / MODEL.counterHz) * 1000).toFixed(3);
	const stallCycles = thousands(
		Math.round(MODEL.cpuHz * 2 * MODEL.pcieLinkNs * 1e-9),
	);

	return (
		<>
			<div className="notes-grid">
				<Note title="What you are looking at" open>
					<p>
						The board is a Raspberry Pi 5 running a{" "}
						{`${GUEST_FACTS.imageBytes}-byte`} Rust program. It makes GPIO17 an
						output, sets up the serial port on GPIO14 and 15, then every half
						second flips an LED wired to GPIO17 and the board’s green ACT LED,
						prints <code>on</code> or <code>off</code>, and sleeps. Nothing here
						is a recording. Your browser runs the program one Arm instruction at
						a time in an emulator written for this page, and every line on the
						screen comes from what that emulator did.
					</p>
				</Note>

				<Note title="The knob">
					<p>
						The trace always moves one division a second. At 1 s/div that is
						real time and you see the blink. Each click slows time by 2 or 2.5.
						At 1 ms/div serial bytes are blocks, at 10 µs/div you can read their
						bits, and at 1 µs/div a write takes a visible second to cross the
						board. At 200 ps/div one cycle of the 2.4 GHz clock, {cycle} ps,
						takes two seconds. When nothing would happen for over half a screen,
						the analyzer skips to the next trigger and marks the cut with how
						much time it skipped. Turning toward finer divisions replays the
						last trigger at the new scale instead of showing an empty screen.
					</p>
				</Note>

				<Note title="Why a blink takes a microsecond">
					<p>
						On a Pi 4 the GPIO pins belong to the main chip. On a Pi 5 they
						belong to RP1, a separate I/O chip Raspberry Pi designed, reached
						over four lanes of PCI Express. RP1’s datasheet puts that link at
						“typically 1μs”. A store to RP1 is posted: the core hands it off and
						moves on after about {MODEL.pcieIssueNs} ns while the write travels.
						A load has to wait for a request and a reply, at least two link
						times. The program checks the serial port’s FIFO before every byte,
						and each check stalls the core about {GUEST_FACTS.pollUs} µs, close
						to {stallCycles} cycles. The datasheet’s advice is what the trace
						shows: pipeline writes, avoid reads.
					</p>
					<p>
						Measured on real boards, a loop of register writes toggles a pin at
						about {MEASURED.pi5ToggleMHz} MHz on a Pi 5 against about{" "}
						{MEASURED.pi4ToggleMHz} MHz on a Pi 4. A Raspberry Pi engineer gives
						RP1’s pins a {MEASURED.ratedToggleMHz} MHz rating and says RP1
						accepts writes to its pin registers at {MEASURED.rioMHz} MHz.
					</p>
				</Note>

				<Note title="Reading the analyzer">
					<p>
						Cores has one row per Cortex-A76: bright while running, yellow while
						asleep in <code>wfe</code>, a thin line while off. Cores 1 to 3 stay
						parked, as the firmware leaves them until a program asks for them.
						Core 0 has one box per instruction, red when it waits on RP1. When
						instructions are narrower than a pixel, brightness shows how much of
						that pixel the core was busy, and a tick under the row marks every
						pixel where it ran at all. Waking for a timer check takes a few
						nanoseconds out of 1.2 ms, so at coarse settings the row stays dark
						with a row of ticks. The bus lane has the core at the top, DRAM in
						the middle and RP1 at the bottom. Each access is a line down to
						where it is served, and back up for reads: blue to DRAM, yellow for
						posted writes to RP1, red for reads from it.
					</p>
					<p>
						GPIO17 is header pin 11. TXD is GPIO14 on pin 8; each byte is a
						start bit, eight data bits from the lowest, and a stop bit. ACT is
						the green LED, on GPIO 9 of the BCM2712’s always-on block. Hatching
						means nothing drives the pin.
					</p>
				</Note>

				<Note title="A half second is not quite">
					<p>
						The program sleeps with <code>wfe</code>, which waits for an event,
						and turns on the timer’s event stream: one event every 2¹⁶ ticks of
						the 54 MHz counter, {event} ms. The sleep ends at the first event
						after its deadline, so the first half second here lasts{" "}
						{GUEST_FACTS.firstHalfMs} ms and the ones after it{" "}
						{GUEST_FACTS.nextHalfMs} ms. The first byte leaves at{" "}
						{GUEST_FACTS.firstByteUs} µs after reset.
					</p>
				</Note>

				<Note title="Boot">
					<p>
						On a real Pi 5 a boot ROM and a bootloader in the board’s EEPROM
						bring up clocks, memory and RP1, read <code>config.txt</code>, load
						the program and start Trusted Firmware-A on the Arm cores, which
						enters the program at EL2 on core 0 with the other cores parked.
						Raspberry Pi’s published log of a Compute Module 5 booting from SD
						reaches “Starting OS” at {thousands(MEASURED.bootToOsMs)} ms. This
						page starts at that hand-off and does not emulate the firmware.{" "}
						<code>config.txt</code> sets the load address, keeps RP1’s PCIe link
						up with <code>pciex4_reset=0</code> and has the firmware start UART0
						with <code>enable_rp1_uart=1</code>, so the program needs no PCIe
						driver. Requests to start other cores would be answered by a model
						of the firmware’s PSCI calls, not by its code.
					</p>
				</Note>

				<Note title="The program">
					<p>
						Rust without the standard library, built for{" "}
						<code>aarch64-unknown-none-softfloat</code> at opt-level{" "}
						{GUEST_FACTS.optLevel} and linked at <code>0x80000</code>. A{" "}
						{GUEST_FACTS.bootInstructions}-instruction entry in{" "}
						<code>boot.s</code> parks every core but 0, sets the stack, clears
						memory and turns on the instruction cache. The source panel follows
						the program counter through the compiler’s line tables, inlined
						calls included: <code>main.rs:27 / uart.rs:35 / mmio.rs:8</code> is
						a volatile read inside the FIFO check inside the print in{" "}
						<code>main</code>. Optimized code hops between lines; that is the
						compiler interleaving work, not the emulator.
					</p>
				</Note>

				<Note title="What is modeled">
					<ul className="notes-list">
						<li>
							The CPU runs at 2.4 GHz, one instruction a cycle unless it waits.
							A real Cortex-A76 issues up to four a cycle, out of order. This is
							right instruction by instruction, not cycle by cycle, and the
							multiply and divide costs are placeholders, not Arm’s figures.
						</li>
						<li>
							With the MMU off every data access goes all the way out:{" "}
							{MODEL.dramNs} ns to DRAM, inside the {MEASURED.dramNs} ns
							measured on a Pi 5. Fetches go through a 64 KiB, 4-way instruction
							cache, the size in the Pi 5’s device tree.
						</li>
						<li>
							PCIe to RP1 takes {thousands(MODEL.pcieLinkNs)} ns each way and{" "}
							{MODEL.pcieIssueNs} ns to issue a write; writes to RP1’s pin
							registers arrive at least {MODEL.rioPacingNs} ns apart. The{" "}
							{MODEL.pcieIssueNs} ns is derived from the measured toggle rate,
							not published.
						</li>
						<li>
							The timer counts at 54 MHz, as the firmware sets it. The UART
							clock is {MODEL.rp1UartHz / 1e6} MHz, the datasheet’s “typically”
							value; Circle assumes 50 MHz.
						</li>
						<li>
							The device tree marks the ACT LED active-low, but Circle lights it
							by driving the pin high, which fits Raspberry Pi’s description of
							the LED; here high is lit. That is an inference.
						</li>
						<li>
							Not modeled yet: interrupts, the MMU and data caches, the other
							three cores running, floating point and SIMD.
						</li>
					</ul>
				</Note>

				<Note title="Checking the emulator">
					<p>
						Two referees check the instruction set. {thousands(d.words)} random
						instruction words from every integer class were decoded here and by
						LLVM’s <code>llvm-objdump</code>: {thousands(d.matched)} print
						identically and {d.disagree} disagree. Of the rest, {d.float} are
						floating point or SIMD, outside this model, and {thousands(d.later)}{" "}
						only have names in architectures newer than the A76’s Armv8.2. Then{" "}
						{thousands(n.cases)} random instructions were run here and on the
						Apple silicon core of the Mac that built this page, from the same
						random registers, flags and memory. All {thousands(n.agree)} agree,
						across {n.mnemonics} mnemonics. Tests also check that the listing on
						this page is what the decoder prints, that the program blinks and
						prints on schedule, and that the GPIO17 write reaches the pin one
						link time after the store.
					</p>
					<p>
						This program has not been run on a physical Pi 5 for this page. Its
						addresses and registers come from Raspberry Pi’s datasheets, device
						tree and firmware source.
					</p>
				</Note>

				<Note title="The board">
					<p>
						The board is Raspberry Pi’s own 3D model of the Pi 5, published as a
						STEP file under the MIT license. Read whole, the file fails to mesh
						in OpenCascade’s WebAssembly build, so each of its{" "}
						{thousands(BOARD_MODEL.parts)} parts is cut out with its colors,
						meshed alone and put back with the file’s own placements. The{" "}
						{thousands(BOARD_MODEL.underside)} parts under the board are left
						out, since the camera never sees them, and the rest is simplified
						from {thousands(BOARD_MODEL.triangles.before)} to{" "}
						{thousands(BOARD_MODEL.triangles.after)} triangles, staying within{" "}
						{BOARD_MODEL.toleranceMm} mm of the original surfaces. Colors come
						from the model; how shiny each one is was chosen here.
					</p>
					<p>
						The four squares on the BCM2712 lid, the PCIe lanes and their
						packets, and the LED on pin 11 with its resistor and a ground wire
						to pin 9 are drawn on top by this page. Drag the board sideways to
						turn it.
					</p>
				</Note>
			</div>

			<h3>Sources</h3>
			<ol className="notes-sources">
				{SOURCES.map((s) => (
					<li key={s.href}>
						<Out href={s.href}>{s.text}</Out>
					</li>
				))}
			</ol>
		</>
	);
}
