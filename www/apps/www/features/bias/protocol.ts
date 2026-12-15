import type { Layout } from "./atelier";
import type { ClothMesh } from "./mesh";

export interface Sewn {
	pieces: { mesh: ClothMesh; bounds: [number, number, number, number] }[];
	coverage: number;
	cloth: number;
}

export interface ToWorker {
	layout: Layout;
	rough: boolean;
}

export type FromWorker = Sewn;
