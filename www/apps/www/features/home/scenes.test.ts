import { describe, expect, it } from "vitest";
import { experiments } from "../catalog/catalog";
import { featuredPosters, scenes } from "./scenes";

describe("featured posters", () => {
	it("lists each featured project once and keeps hidden experiments out", () => {
		const ids = scenes.map(({ experiment }) => experiment.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const { experiment } of scenes) {
			expect(experiments).toContain(experiment);
		}
	});

	it("keeps the same prints as projects rotate through each position", () => {
		const ids = experiments.map(({ id }) => id);
		const prints = featuredPosters(ids).map(({ experiment, ...art }) => art);
		for (let start = 0; start < ids.length; start++) {
			const rotated = [...ids.slice(start), ...ids.slice(0, start)];
			const next = featuredPosters(rotated);
			expect(next.map(({ experiment }) => experiment.id)).toEqual(rotated);
			expect(next.map(({ experiment, ...art }) => art)).toEqual(prints);
		}
	});

	it("only renders the selections supplied", () => {
		expect(featuredPosters([])).toEqual([]);
		const [first] = experiments;
		expect(featuredPosters([first.id])).toMatchObject([{ experiment: first }]);
	});
});
