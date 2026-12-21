import {
	type Camera,
	Color,
	DataTexture,
	DepthStencilFormat,
	DepthTexture,
	DoubleSide,
	HalfFloatType,
	type Material,
	Matrix4,
	MeshNormalMaterial,
	NearestFilter,
	NoBlending,
	type Object3D,
	RepeatWrapping,
	type Scene,
	ShaderMaterial,
	type Texture,
	UnsignedInt248Type,
	Vector2,
	type WebGLRenderer,
	WebGLRenderTarget,
} from "three";
import { SimplexNoise } from "three/examples/jsm/math/SimplexNoise.js";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

export interface OcclusionOptions {
	trace: {
		radius: number;
		distanceExponent: number;
		thickness: number;
		distanceFallOff: number;
		scale: number;
		samples: number;
	};
	denoise: {
		lumaPhi: number;
		depthPhi: number;
		normalPhi: number;
		radius: number;
		rings: number;
		samples: number;
	};
}

export interface Occlusion {
	readonly map: Texture;
	readonly target: WebGLRenderTarget;
	readonly materials: {
		readonly normal: Material;
		readonly trace: Material;
		readonly denoise: Material;
	};
	setSize(width: number, height: number): void;
	render(renderer: WebGLRenderer): void;
	dispose(): void;
}

const TRACE_NOISE = 5;
const DENOISE_NOISE = 64;
const FACING = 0x7777ff;
const OPEN = 0xffffff;

const VERTEX = `
varying vec2 vUv;

void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SURFACE = `
varying vec2 vUv;
uniform sampler2D tNormal;
uniform sampler2D tDepth;
uniform sampler2D tNoise;
uniform vec2 resolution;
uniform mat4 projectionInverse;

#include <common>
#include <packing>

vec3 viewPositionAt(const in vec2 uv, const in float depth) {
	vec4 clip = vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
	vec4 view = projectionInverse * clip;
	return view.xyz / view.w;
}

float depthAt(const in vec2 uv) {
	return textureLod(tDepth, uv, 0.0).r;
}

vec3 normalAt(const in vec2 uv) {
	return unpackRGBToNormal(textureLod(tNormal, uv, 0.0).rgb);
}

vec4 noiseAt(const in vec2 uv) {
	return textureLod(tNoise, uv * resolution / vec2(textureSize(tNoise, 0)), 0.0);
}
`;

const TRACE = `
${SURFACE}
uniform mat4 projection;
uniform float radius;
uniform float distanceExponent;
uniform float thickness;
uniform float distanceFallOff;
uniform float scale;

const int DIRECTIONS = SAMPLES < 30 ? 3 : 5;
const int STEPS = (SAMPLES + DIRECTIONS - 1) / DIRECTIONS;

vec3 sceneAt(const in vec3 viewPosition) {
	vec4 clip = projection * vec4(viewPosition, 1.0);
	vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
	return viewPositionAt(uv, depthAt(uv));
}

float raise(const in float horizon, const in vec3 delta, const in vec3 viewDir, const in int j) {
	if (!(abs(delta.z) < thickness)) return horizon;

	float found = dot(viewDir, normalize(delta));
	return horizon + max(0.0, (found - horizon) * mix(1.0, 2.0 / float(j + 2), distanceFallOff));
}

void main() {
	float depth = depthAt(vUv);

	if (depth >= 1.0) discard;

	vec3 viewPosition = viewPositionAt(vUv, depth);
	vec3 viewNormal = normalAt(vUv);
	vec3 viewDir = normalize(-viewPosition);
	vec4 noise = noiseAt(vUv);
	vec3 tangent = normalize(vec3(noise.xy * 2.0 - 1.0, 0.0));
	mat3 kernel = mat3(tangent, vec3(-tangent.y, tangent.x, 0.0), vec3(0.0, 0.0, 1.0));
	float reach = radius * (0.5 + 0.5 * noise.w);
	float ao = 0.0;

	for (int i = 0; i < DIRECTIONS; ++i) {
		float angle = float(i) / float(DIRECTIONS) * PI;
		vec3 direction = normalize(kernel * vec3(cos(angle), sin(angle), 0.0));
		vec3 sliceBitangent = normalize(cross(direction, viewDir));
		vec3 sliceTangent = cross(sliceBitangent, viewDir);
		vec3 sliceNormal = normalize(viewNormal - sliceBitangent * dot(viewNormal, sliceBitangent));
		vec3 edge = cross(sliceNormal, sliceBitangent);
		vec2 horizons = vec2(dot(viewDir, edge), dot(viewDir, -edge));

		for (int j = 0; j < STEPS; ++j) {
			vec3 offset = direction * reach * pow(float(j + 1) / float(STEPS), distanceExponent);

			horizons.x = raise(horizons.x, sceneAt(viewPosition + offset) - viewPosition, viewDir, j);
			horizons.y = raise(horizons.y, sceneAt(viewPosition - offset) - viewPosition, viewDir, j);
		}

		vec2 sines = sqrt(1.0 - horizons * horizons);
		float across = 0.5 * (acos(horizons.y) - acos(horizons.x) + sines.x * horizons.x - sines.y * horizons.y);
		float along = 0.5 * (2.0 - horizons.x * horizons.x - horizons.y * horizons.y);

		ao += dot(sliceNormal, sliceTangent) * across + dot(sliceNormal, viewDir) * along;
	}

	ao = pow(clamp(ao / float(DIRECTIONS), 0.0, 1.0), scale);
	gl_FragColor = vec4(vec3(ao), 1.0);
}
`;

const DENOISE = `
${SURFACE}
uniform sampler2D tDiffuse;
uniform float lumaPhi;
uniform float depthPhi;
uniform float normalPhi;
uniform float radius;

const vec3 disk[SAMPLES] = SAMPLE_VECTORS;

float lumaOf(const in vec3 color) {
	return dot(vec3(0.2125, 0.7154, 0.0721), color);
}

void main() {
	float depth = depthAt(vUv);
	vec3 viewNormal = normalAt(vUv);

	if (depth == 1.0 || dot(viewNormal, viewNormal) == 0.0) discard;

	vec3 center = textureLod(tDiffuse, vUv, 0.0).rgb;
	vec3 viewPosition = viewPositionAt(vUv, depth);
	float turn = noiseAt(vUv).x * 2.0 * PI;
	mat2 rotation = mat2(sin(turn), -cos(turn), sin(turn), cos(turn));
	vec3 denoised = center;
	float total = 1.0;

	for (int i = 0; i < SAMPLES; i++) {
		vec2 uv = vUv + rotation * (disk[i].xy * (1.0 + disk[i].z * (radius - 1.0)) / resolution);
		vec3 neighbor = textureLod(tDiffuse, uv, 0.0).rgb;
		vec3 neighborPosition = viewPositionAt(uv, depthAt(uv));
		float normalWeight = pow(max(dot(viewNormal, normalAt(uv)), 0.0), normalPhi);
		float lumaWeight = max(1.0 - abs(lumaOf(neighbor) - lumaOf(center)) / lumaPhi, 0.0);
		float depthWeight = max(1.0 - abs(dot(viewPosition - neighborPosition, viewNormal)) / depthPhi, 0.0);
		float weight = lumaWeight * depthWeight * normalWeight;

		denoised += weight * neighbor;
		total += weight;
	}

	gl_FragColor = vec4(denoised / total, 1.0);
}
`;

function magicSquare(size: number) {
	const square = new Array<number>(size * size).fill(0);
	let row = Math.floor(size / 2);
	let column = size - 1;
	let next = 1;

	while (next <= square.length) {
		if (row === -1 && column === size) {
			row = 0;
			column = size - 2;
		} else {
			if (column === size) column = 0;

			if (row < 0) row = size - 1;
		}

		if (square[row * size + column] !== 0) {
			column -= 2;
			row++;
			continue;
		}

		square[row * size + column] = next++;
		column++;
		row--;
	}

	return square;
}

function noiseTexture(data: Uint8Array<ArrayBuffer>, size: number) {
	const texture = new DataTexture(data, size, size);

	texture.wrapS = RepeatWrapping;
	texture.wrapT = RepeatWrapping;
	texture.needsUpdate = true;

	return texture;
}

function traceNoise(size: number) {
	const square = magicSquare(size);
	const data = new Uint8Array(square.length * 4);

	square.forEach((value, i) => {
		const angle = (2 * Math.PI * value) / square.length;

		data[i * 4] = (Math.cos(angle) * 0.5 + 0.5) * 255;
		data[i * 4 + 1] = (Math.sin(angle) * 0.5 + 0.5) * 255;
		data[i * 4 + 2] = 127;
		data[i * 4 + 3] = 255;
	});

	return noiseTexture(data, size);
}

function denoiseNoise(size: number) {
	const simplex = new SimplexNoise();
	const data = new Uint8Array(size * size * 4);
	const level = (x: number, y: number) =>
		(simplex.noise(x, y) * 0.5 + 0.5) * 255;

	for (let x = 0; x < size; x++) {
		for (let y = 0; y < size; y++) {
			const i = (x * size + y) * 4;

			data[i] = level(x, y);
			data[i + 1] = level(x + size, y);
			data[i + 2] = level(x, y + size);
			data[i + 3] = level(x + size, y + size);
		}
	}

	return noiseTexture(data, size);
}

function sampleDisk(samples: number, rings: number) {
	const points = Array.from({ length: samples }, (_, i) => {
		const angle = (2 * Math.PI * rings * i) / samples;

		return `vec3(${Math.cos(angle)}, ${Math.sin(angle)}, ${i / (samples - 1)})`;
	});

	return `vec3[SAMPLES](${points.join(",")})`;
}

const uniforms = (values: Record<string, unknown>) =>
	Object.fromEntries(
		Object.entries(values).map(([name, value]) => [name, { value }]),
	);

const casts = (object: Object3D) =>
	!("isPoints" in object || "isLine" in object || "isLine2" in object);

export function createOcclusion(
	scene: Scene,
	camera: Camera,
	{ trace, denoise }: OcclusionOptions,
): Occlusion {
	const depth = new DepthTexture(1, 1, UnsignedInt248Type);

	depth.format = DepthStencilFormat;

	const surface = new WebGLRenderTarget(1, 1, {
		minFilter: NearestFilter,
		magFilter: NearestFilter,
		type: HalfFloatType,
		depthTexture: depth,
	});
	const traced = new WebGLRenderTarget(1, 1, {
		type: HalfFloatType,
		depthBuffer: false,
	});
	const denoised = traced.clone();
	const resolution = new Vector2(1, 1);
	const projection = new Matrix4();
	const projectionInverse = new Matrix4();
	const noises = [traceNoise(TRACE_NOISE), denoiseNoise(DENOISE_NOISE)];
	const shared = {
		tNormal: surface.texture,
		tDepth: depth,
		resolution,
		projectionInverse,
	};
	const { samples: traceSamples, ...traceValues } = trace;
	const { samples: denoiseSamples, rings, ...denoiseValues } = denoise;

	const materials = {
		normal: new MeshNormalMaterial({ blending: NoBlending, side: DoubleSide }),
		trace: new ShaderMaterial({
			defines: { SAMPLES: traceSamples },
			uniforms: uniforms({
				...shared,
				...traceValues,
				tNoise: noises[0],
				projection,
			}),
			vertexShader: VERTEX,
			fragmentShader: TRACE,
			blending: NoBlending,
			depthTest: false,
			depthWrite: false,
		}),
		denoise: new ShaderMaterial({
			defines: {
				SAMPLES: denoiseSamples,
				SAMPLE_VECTORS: sampleDisk(denoiseSamples, rings),
			},
			uniforms: uniforms({
				...shared,
				...denoiseValues,
				tNoise: noises[1],
				tDiffuse: traced.texture,
			}),
			vertexShader: VERTEX,
			fragmentShader: DENOISE,
			depthTest: false,
			depthWrite: false,
		}),
	};
	const quad = new FullScreenQuad();
	const hidden: Object3D[] = [];
	const clearColor = new Color();

	const into = (
		renderer: WebGLRenderer,
		target: WebGLRenderTarget,
		color: number,
		draw: () => void,
	) => {
		const { autoClear } = renderer;
		const clearAlpha = renderer.getClearAlpha();

		renderer.getClearColor(clearColor);
		renderer.setRenderTarget(target);
		renderer.autoClear = false;
		renderer.setClearColor(color, 1);
		renderer.clear();
		draw();
		renderer.autoClear = autoClear;
		renderer.setClearColor(clearColor, clearAlpha);
	};

	const fill = (
		renderer: WebGLRenderer,
		target: WebGLRenderTarget,
		material: Material,
	) =>
		into(renderer, target, OPEN, () => {
			quad.material = material;
			quad.render(renderer);
		});

	return {
		map: denoised.texture,
		target: traced,
		materials,
		setSize(width, height) {
			resolution.set(width, height);

			for (const target of [surface, traced, denoised])
				target.setSize(width, height);
		},
		render(renderer) {
			scene.traverse((object) => {
				if (casts(object) || !object.visible) return;

				object.visible = false;
				hidden.push(object);
			});

			into(renderer, surface, FACING, () => {
				scene.overrideMaterial = materials.normal;
				renderer.render(scene, camera);
				scene.overrideMaterial = null;
			});

			for (const object of hidden) object.visible = true;

			hidden.length = 0;
			projection.copy(camera.projectionMatrix);
			projectionInverse.copy(camera.projectionMatrixInverse);
			fill(renderer, traced, materials.trace);
			fill(renderer, denoised, materials.denoise);
		},
		dispose() {
			for (const target of [surface, traced, denoised]) target.dispose();

			for (const material of Object.values(materials)) material.dispose();

			for (const noise of noises) noise.dispose();

			quad.dispose();
		},
	};
}
