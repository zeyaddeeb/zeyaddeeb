import { fitOf } from "./atelier";
import { clothMesh } from "./mesh";
import type { FromWorker, ToWorker } from "./protocol";

const scope = self as unknown as {
	postMessage: (message: FromWorker, transfer: Transferable[]) => void;
	onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};

scope.onmessage = ({ data }) => {
	const { form, fit } = fitOf(data.layout, data.rough);
	const pieces = fit.cuts.map((cut) => ({
		mesh: clothMesh(form, cut),
		bounds: cut.bounds,
	}));

	scope.postMessage(
		{ pieces, coverage: fit.coverage, cloth: fit.cloth },
		pieces.flatMap(({ mesh }) => [
			mesh.draped.buffer,
			mesh.flat.buffer,
			mesh.normals.buffer,
			mesh.cloth.buffer,
			mesh.margins.buffer,
			mesh.index.buffer,
		]),
	);
};
