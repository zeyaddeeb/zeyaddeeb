import {
	HalfFloatType,
	PerspectiveCamera,
	PMREMGenerator,
	type Scene,
	type WebGLRenderer,
	WebGLRenderTarget,
} from "three";
import { settle } from "./warm-up";

export async function environmentFrom(
	renderer: WebGLRenderer,
	room: Scene,
	sigma = 0,
	near = 0.1,
	far = 100,
) {
	const probe = new WebGLRenderTarget(1, 1, { type: HalfFloatType });

	renderer.setRenderTarget(probe);

	const ready = renderer.compileAsync(
		room,
		new PerspectiveCamera(90, 1, near, far),
	);

	renderer.setRenderTarget(null);
	await ready;
	probe.dispose();
	settle(renderer);

	const pmrem = new PMREMGenerator(renderer);
	const environment = pmrem.fromScene(room, sigma, near, far);

	pmrem.dispose();

	return environment;
}
