import { describe, expect, it } from "vitest";
import { adapter, drafter, onStage, percent, signed } from "./words";

describe("words", () => {
	it("names an adapter by the day it was trained", () => {
		expect(adapter("20261214-020412-a1b2c3")).toBe("the Dec 14 adapter");
		expect(adapter("hand-made")).toBe("adapter hand-made");
		expect(onStage(null)).toBe("the base model");
	});

	it("names the drafter", () => {
		expect(drafter("Qwen4-35B-A3B-4bit", "Qwen4-35B-A3B-4bit")).toBe(
			"the base model",
		);
		expect(drafter("20261214-020412-a1b2c3", null)).toBe("the Dec 14 adapter");
	});

	it("prints signs with a real minus and no negative zero", () => {
		expect(signed(-0.031)).toBe("−0.03");
		expect(signed(0.081)).toBe("+0.08");
		expect(signed(-0.001)).toBe("0.00");
		expect(percent(0.3871)).toBe("39%");
	});
});
