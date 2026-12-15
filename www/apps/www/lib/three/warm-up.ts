import type {
	BufferGeometry,
	Camera,
	Material,
	Object3D,
	Scene,
	WebGLRenderer,
	WebGLRenderTarget,
} from "three";

type Drawable = Object3D & {
	geometry: BufferGeometry;
	material: Material | Material[];
};

interface Pass {
	scene: Object3D;
	lit?: Scene;
	target: WebGLRenderTarget;
}

interface WarmUp {
	renderer: WebGLRenderer;
	scene: Scene;
	camera: Camera;
	passes?: Pass[];
	render?: () => void;
	signal?: AbortSignal;
}

const frame = () =>
	new Promise<void>((resolve) => {
		requestAnimationFrame(() => setTimeout(resolve, 0));
	});

async function finished(renderer: WebGLRenderer) {
	const gl = renderer.getContext() as WebGL2RenderingContext;
	const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);

	gl.flush();

	do await frame();
	while (
		fence &&
		!gl.isContextLost() &&
		gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED
	);

	gl.deleteSync(fence);
}

function drawables(scene: Object3D) {
	const found: Drawable[] = [];

	scene.traverse((object) => {
		const drawable = object as Drawable;

		if (drawable.geometry && drawable.material) found.push(drawable);
	});

	return found;
}

function signature(object: Drawable) {
	const materials = Array.isArray(object.material)
		? object.material
		: [object.material];
	const layout = Object.entries(object.geometry.attributes)
		.map(([name, a]) => `${name}${a.itemSize}${a.normalized ? "n" : ""}`)
		.sort()
		.join();

	return `${object.type}|${materials.map((m) => m.uuid).join()}|${layout}`;
}

export function settle(renderer: WebGLRenderer) {
	for (const program of renderer.info.programs ?? []) {
		program.getUniforms();
		program.getAttributes();
	}
}

export async function warmUp({
	renderer,
	scene,
	camera,
	passes = [],
	render = () => renderer.render(scene, camera),
	signal,
}: WarmUp) {
	await renderer.compileAsync(scene, camera);

	for (const pass of passes) {
		if (signal?.aborted) return;

		renderer.setRenderTarget(pass.target);

		const ready = renderer.compileAsync(pass.scene, camera, pass.lit ?? null);

		renderer.setRenderTarget(null);
		await ready;
	}

	if (signal?.aborted) return;

	settle(renderer);

	const all = drawables(scene);
	const samples = new Map(all.map((object) => [signature(object), object]));

	for (const sample of samples.values()) {
		await finished(renderer);

		if (signal?.aborted) return;

		const masks = all.map((object) => object.layers.mask);
		const culled = sample.frustumCulled;
		const mask = sample.layers.mask;

		for (const object of all) object.layers.mask = 0;

		sample.layers.mask = mask;
		sample.frustumCulled = false;
		renderer.shadowMap.needsUpdate = true;

		try {
			render();
			renderer.clear();
		} finally {
			sample.frustumCulled = culled;
			all.forEach((object, i) => {
				object.layers.mask = masks[i];
			});
		}
	}

	await finished(renderer);
	renderer.shadowMap.needsUpdate = true;
}
