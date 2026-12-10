import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BOARD_MODEL } from "./board-model";
import { Capture, KIND, type Model, PIN, UNIT } from "./capture";
import { GUEST_FACTS, MODEL } from "./facts";
import { GUEST } from "./guest-data";
import { imageBytes } from "./program";
import { TIMEBASES } from "./timebase";

type Wasm = typeof import("@zeyaddeeb/wasm");

const build = fileURLToPath(
	new URL(
		"../../../../packages/wasm/build/node/zeyaddeeb_wasm.js",
		import.meta.url,
	),
);
const wasm = existsSync(build)
	? (createRequire(import.meta.url)(build) as Wasm)
	: null;

function boot(seconds: number) {
	if (!wasm) throw new Error("wasm node build missing");

	const model = JSON.parse(wasm.pi_model()) as Model;
	const capture = new Capture(new wasm.Pi5(imageBytes()), model);

	capture.ensure(seconds * model.clocks.ticks_per_second, 50_000_000);
	return capture;
}

describe("the timebase", () => {
	it("runs from one second to 200 picoseconds in 1, 2, 5 steps", () => {
		expect(TIMEBASES).toHaveLength(30);
		expect(TIMEBASES[0]).toBe(1);
		expect(TIMEBASES[29]).toBeCloseTo(2e-10, 20);

		for (let i = 1; i < TIMEBASES.length; i++)
			expect([2, 2.5]).toContainEqual(
				Number((TIMEBASES[i - 1] / TIMEBASES[i]).toFixed(6)),
			);
	});
});

describe.skipIf(!wasm)("the emulated Pi 5", () => {
	it("prints the same listing the page shows", () => {
		if (!wasm) return;

		for (const code of GUEST.code)
			expect(wasm.pi_disassemble(code.word, code.pc)).toBe(code.text);

		expect(GUEST.image.length / 2).toBe(GUEST_FACTS.imageBytes);
		expect(GUEST.code).toHaveLength(GUEST_FACTS.instructions);
	});

	it("quotes the model the emulator runs", () => {
		if (!wasm) return;

		const model = JSON.parse(wasm.pi_model()) as Model;

		expect(model.clocks.cpu_hz).toBe(MODEL.cpuHz);
		expect(model.clocks.counter_hz).toBe(MODEL.counterHz);
		expect(model.clocks.rp1_uart_hz).toBe(MODEL.rp1UartHz);
		expect(model.latency_ns.dram).toBeCloseTo(MODEL.dramNs, 6);
		expect(model.latency_ns.peripheral).toBeCloseTo(MODEL.peripheralNs, 6);
		expect(model.latency_ns.pcie_link).toBeCloseTo(MODEL.pcieLinkNs, 6);
		expect(model.latency_ns.pcie_issue).toBeCloseTo(MODEL.pcieIssueNs, 6);
		expect(model.latency_ns.rio_pacing).toBeCloseTo(MODEL.rioPacingNs, 6);
	});

	it("blinks every half second and prints what it says", () => {
		const capture = boot(1.2);
		const tps = capture.tps;
		const frames = capture.uart(UNIT.rp1Uart);
		let text = "";

		for (let i = 0; i < frames.count; i++)
			text += String.fromCharCode(frames.get(i, 2));

		expect(text).toBe("blink\r\non\r\noff\r\non\r\n");
		expect(frames.time(0) / tps).toBeLessThan(10e-6);

		const led = capture.pin(PIN.led);
		const edges: number[] = [];

		for (let i = 1; i < led.count; i++) edges.push(led.time(i) / tps);

		const event = MODEL.eventStreamCounts / MODEL.counterHz;

		expect(edges).toHaveLength(4);

		for (const gap of [edges[2] - edges[1], edges[3] - edges[2]]) {
			expect(gap).toBeGreaterThan(0.5);
			expect(gap).toBeLessThan(0.5 + event + 20e-6);
		}

		expect((edges[2] - edges[1]) * 1000).toBeCloseTo(
			GUEST_FACTS.firstHalfMs,
			3,
		);
		expect((edges[3] - edges[2]) * 1000).toBeCloseTo(GUEST_FACTS.nextHalfMs, 3);
		expect(frames.time(0) / tps).toBeCloseTo(GUEST_FACTS.firstByteUs * 1e-6, 7);
		expect(capture.level(PIN.act, edges[2] * tps)).toBe(
			capture.level(PIN.led, edges[2] * tps),
		);
	});

	it("lights GPIO17 when the posted write reaches RP1, a link time after the store", () => {
		const capture = boot(0.001);
		const tps = capture.tps;
		const bus = capture.bus[0];
		const led = capture.pin(PIN.led);
		const rise = led.time(led.count - 1);
		let write = -1;

		for (let i = 0; i < bus.count; i++)
			if (bus.get(i, 6) === KIND.posted && bus.get(i, 1) === rise) write = i;

		expect(write).toBeGreaterThanOrEqual(0);

		const flight = ((bus.get(write, 1) - bus.time(write)) / tps) * 1e9;

		expect(flight).toBeGreaterThanOrEqual(MODEL.pcieLinkNs);
		expect(flight).toBeLessThan(MODEL.pcieLinkNs * 1.1);
	});

	it("replays registers from the write trace", () => {
		const capture = boot(0.001);
		const r = capture.registers[0].at(capture.horizon);

		expect(r[10 * 2]).toBe(0x0003_0018);
		expect(r[10 * 2 + 1]).toBe(0x1f);
		expect(r[33 * 2]).toBe(2);
	});

	it("skips the quiet half second on an LED trigger", () => {
		const capture = boot(0.001);

		for (let frame = 0; frame < 2400 && capture.jumps.length < 2; frame++)
			capture.advance(1 / 60, 1e-3, "led");

		const gaps = capture.jumps.map((j) => (j.to - j.from) / capture.tps);

		expect(gaps.length).toBeGreaterThanOrEqual(1);
		expect(Math.max(...gaps)).toBeGreaterThan(0.4);
	});
});

describe("board model", () => {
	const glb = readFileSync(
		fileURLToPath(new URL("../../public/pi/pi5.glb", import.meta.url)),
	);
	const json = JSON.parse(
		glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8"),
	) as {
		extensionsRequired?: string[];
		nodes: { name?: string; extras?: Record<string, unknown> }[];
	};

	it("is the generated file the notes describe", () => {
		expect(glb.subarray(0, 4).toString("latin1")).toBe("glTF");
		expect(glb.byteLength).toBe(BOARD_MODEL.bytes);
		expect(json.extensionsRequired).toContain("EXT_meshopt_compression");
	});

	it("carries the license and the anchors the overlays use", () => {
		const board = json.nodes.find((n) => n.name === "board");

		expect(String(board?.extras?.license)).toContain("MIT");
		expect(board?.extras?.anchors).toEqual(BOARD_MODEL.anchors);
		expect(
			readFileSync(
				fileURLToPath(
					new URL("../../public/pi/pi5-LICENSE.txt", import.meta.url),
				),
				"utf8",
			),
		).toContain("Copyright (c) 2026 Raspberry Pi Ltd");
	});

	it("puts the status LED where the drawing does", () => {
		const [x, , z] = BOARD_MODEL.anchors.led;

		expect(x + 42.5).toBeCloseTo(0.9, 0);
		expect(z + 28).toBeCloseTo(42.7, 0);
	});
});
