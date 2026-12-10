import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SOURCE =
	"https://datasheets.raspberrypi.com/rpi5/RaspberryPi5-step.zip";
const STEP = "rpi-5b_no_graphics.step";
const OUTPUT = fileURLToPath(new URL("../public/pi/pi5.glb", import.meta.url));
const FACTS = fileURLToPath(
	new URL("../features/pi/board-model.ts", import.meta.url),
);
const NOTICE = fileURLToPath(
	new URL("../public/pi/pi5-LICENSE.txt", import.meta.url),
);
const TOOLS = process.env.PI_MODEL_TOOLS ?? join(tmpdir(), "pi-model-tools");
const PACKAGES = {
	"occt-import-js": "0.0.23",
	"@gltf-transform/core": "4.5.1",
	"@gltf-transform/extensions": "4.5.1",
	"@gltf-transform/functions": "4.5.1",
	meshoptimizer: "1.3.0",
};
const MESHING = {
	linearUnit: "millimeter",
	linearDeflectionType: "absolute_value",
	linearDeflection: 0.05,
	angularDeflection: 0.6,
};
const GEOMETRY = [
	"ADVANCED_BREP_SHAPE_REPRESENTATION",
	"MANIFOLD_SURFACE_SHAPE_REPRESENTATION",
];

async function tools() {
	const ready = Object.keys(PACKAGES).every((name) =>
		existsSync(join(TOOLS, "node_modules", name, "package.json")),
	);

	if (!ready) {
		mkdirSync(TOOLS, { recursive: true });
		writeFileSync(
			join(TOOLS, "package.json"),
			JSON.stringify(
				{ private: true, type: "module", dependencies: PACKAGES },
				null,
				2,
			),
		);

		const run = spawnSync(
			"npm",
			["install", "--no-audit", "--no-fund", "--loglevel=error"],
			{ cwd: TOOLS, stdio: ["ignore", 2, 2] },
		);

		if (run.status !== 0) throw new Error(`npm install failed in ${TOOLS}`);
	}

	const entry = join(TOOLS, "pi-model-entry.mjs");

	writeFileSync(
		entry,
		[
			'export * as core from "@gltf-transform/core";',
			'export * as extensions from "@gltf-transform/extensions";',
			'export * as functions from "@gltf-transform/functions";',
			'export { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";',
			"",
		].join("\n"),
	);

	const require = createRequire(join(TOOLS, "package.json"));

	return {
		...(await import(pathToFileURL(entry).href)),
		occt: await require("occt-import-js")(),
	};
}

async function source() {
	const zip = join(TOOLS, "RaspberryPi5-step.zip");
	const folder = join(TOOLS, "step");
	const step = join(folder, STEP);

	if (!existsSync(zip)) {
		const response = await fetch(SOURCE);

		if (!response.ok) throw new Error(`${SOURCE}: ${response.status}`);

		writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
	}

	if (!existsSync(step)) {
		mkdirSync(folder, { recursive: true });

		const run = spawnSync("unzip", ["-o", "-q", zip, "-d", folder], {
			stdio: ["ignore", 2, 2],
		});

		if (run.status !== 0) throw new Error(`unzip failed for ${zip}`);
	}

	return {
		text: readFileSync(step, "utf8"),
		license: readFileSync(join(folder, "LICENSE.txt"), "utf8"),
	};
}

export function parse(text) {
	const start = text.indexOf("DATA;") + 5;
	const data = text.slice(start, text.lastIndexOf("ENDSEC;"));
	const entities = new Map();

	for (const m of data.matchAll(/#(\d+)\s*=\s*([\s\S]*?);\s*(?=#\d+\s*=|$)/g))
		entities.set(Number(m[1]), m[2].replace(/\s+/g, " "));

	return { header: text.slice(0, start), entities };
}

const refs = (body) => [...body.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));

function numbers(body) {
	const inner = body.slice(body.indexOf("(", body.indexOf(",")) + 1);

	return inner
		.slice(0, inner.indexOf(")"))
		.split(",")
		.map((v) => Number(v));
}

function placement(entities, id) {
	const body = entities.get(id);
	const [, point, axis, reference] = body
		.slice(body.indexOf("(") + 1, body.lastIndexOf(")"))
		.split(",")
		.map((arg) =>
			arg.trim().startsWith("#") ? Number(arg.trim().slice(1)) : null,
		);
	const p = numbers(entities.get(point));
	const z = axis ? normalize(numbers(entities.get(axis))) : [0, 0, 1];
	let x = reference ? numbers(entities.get(reference)) : [1, 0, 0];

	x = normalize(sub(x, scale(z, dot(x, z))));

	const y = cross(z, x);

	return [
		x[0],
		x[1],
		x[2],
		0,
		y[0],
		y[1],
		y[2],
		0,
		z[0],
		z[1],
		z[2],
		0,
		p[0],
		p[1],
		p[2],
		1,
	];
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
];
const normalize = (a) => scale(a, 1 / (Math.hypot(...a) || 1));

export function multiply(a, b) {
	const out = new Array(16).fill(0);

	for (let c = 0; c < 4; c++)
		for (let r = 0; r < 4; r++)
			for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];

	return out;
}

function rigidInverse(m) {
	const t = [m[12], m[13], m[14]];
	const out = [
		m[0],
		m[4],
		m[8],
		0,
		m[1],
		m[5],
		m[9],
		0,
		m[2],
		m[6],
		m[10],
		0,
		0,
		0,
		0,
		1,
	];

	out[12] = -(out[0] * t[0] + out[4] * t[1] + out[8] * t[2]);
	out[13] = -(out[1] * t[0] + out[5] * t[1] + out[9] * t[2]);
	out[14] = -(out[2] * t[0] + out[6] * t[1] + out[10] * t[2]);
	return out;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function assembly(entities) {
	const children = new Map();
	const isChild = new Set();
	const parents = new Set();

	for (const [, body] of entities) {
		const m = body.match(
			/^\( REPRESENTATION_RELATIONSHIP\('[^']*','[^']*',#(\d+),#(\d+)\) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION\(#(\d+)\)/,
		);

		if (!m) continue;

		const [child, parent, transform] = m.slice(1).map(Number);
		const [from, to] = refs(entities.get(transform));
		const matrix = multiply(
			placement(entities, to),
			rigidInverse(placement(entities, from)),
		);
		const list = children.get(parent) ?? [];

		list.push({ child, matrix });
		children.set(parent, list);
		isChild.add(child);
		parents.add(parent);
	}

	const instances = [];
	const walk = (rep, world) => {
		const body = entities.get(rep) ?? "";

		if (GEOMETRY.some((kind) => body.startsWith(kind)))
			instances.push({ rep, matrix: world });

		for (const { child, matrix } of children.get(rep) ?? [])
			walk(child, multiply(world, matrix));
	};

	for (const root of parents) if (!isChild.has(root)) walk(root, IDENTITY);

	return instances;
}

export function solo(parsed, rep, styles, definitions) {
	const { header, entities } = parsed;
	const out = new Set();
	const stack = [1, definitions.get(rep)];

	while (stack.length) {
		const id = stack.pop();

		if (id === undefined || out.has(id) || !entities.has(id)) continue;

		out.add(id);
		for (const r of refs(entities.get(id))) stack.push(r);
	}

	const styled = [];

	for (const [target, items] of styles)
		if (out.has(target)) styled.push(...items);

	for (const id of styled) {
		const more = [id];

		while (more.length) {
			const next = more.pop();

			if (out.has(next) || !entities.has(next)) continue;

			out.add(next);
			for (const r of refs(entities.get(next))) more.push(r);
		}
	}

	const lines = [...out]
		.sort((a, b) => a - b)
		.map((id) => `#${id} = ${entities.get(id)};`);

	if (styled.length) {
		const context = refs(entities.get(rep)).at(-1);

		lines.push(
			`#${parsed.next} = MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styled.map((s) => `#${s}`).join(",")}),#${context});`,
		);
	}

	return `${header}\n${lines.join("\n")}\nENDSEC;\nEND-ISO-10303-21;\n`;
}

export function indexes(entities) {
	const styles = new Map();
	const definitions = new Map();

	for (const [id, body] of entities) {
		const overriding = body.startsWith("OVER_RIDING_STYLED_ITEM(");

		if (overriding || body.startsWith("STYLED_ITEM(")) {
			const target = refs(body).at(overriding ? -2 : -1);
			const list = styles.get(target) ?? [];

			list.push(id);
			styles.set(target, list);
		}

		if (body.startsWith("SHAPE_DEFINITION_REPRESENTATION(")) {
			const [, rep] = refs(body);

			definitions.set(rep, id);
		}
	}

	return { styles, definitions };
}

export function triangulate(occt, text) {
	const result = occt.ReadStepFile(new TextEncoder().encode(text), MESHING);

	if (!result.success) return [];

	const groups = new Map();

	for (const mesh of result.meshes) {
		const position = mesh.attributes.position.array;
		const index = mesh.index.array;
		const faces = mesh.brep_faces.length
			? mesh.brep_faces
			: [{ first: 0, last: index.length / 3 - 1, color: null }];

		for (const face of faces) {
			const color = face.color ?? mesh.color ?? [0.6, 0.6, 0.6];
			const key = color.map((c) => c.toFixed(3)).join(",");
			let group = groups.get(key);

			if (!group) {
				group = { color, position: [], index: [] };
				groups.set(key, group);
			}

			const remap = new Map();

			for (let t = face.first; t <= face.last; t++)
				for (let k = 0; k < 3; k++) {
					const v = index[t * 3 + k];
					let to = remap.get(v);

					if (to === undefined) {
						to = group.position.length / 3;
						remap.set(v, to);
						group.position.push(
							position[v * 3],
							position[v * 3 + 1],
							position[v * 3 + 2],
						);
					}

					group.index.push(to);
				}
		}
	}

	return [...groups.values()].filter((g) => g.index.length);
}

export async function load(
	kit,
	cache = join(
		TOOLS,
		`parts-${MESHING.linearDeflection}-${MESHING.angularDeflection}.json`,
	),
) {
	if (existsSync(cache)) return JSON.parse(readFileSync(cache, "utf8"));

	const { text } = await source();
	const parsed = parse(text);

	parsed.next =
		[...parsed.entities.keys()].reduce((a, b) => Math.max(a, b), 0) + 1;

	const instances = assembly(parsed.entities);
	const { styles, definitions } = indexes(parsed.entities);
	const reps = [...new Set(instances.map((i) => i.rep))];
	const parts = {};
	let done = 0;

	for (const rep of reps) {
		parts[rep] = triangulate(kit.occt, solo(parsed, rep, styles, definitions));
		done++;
		if (done % 200 === 0) console.error(`${done} of ${reps.length} parts`);
	}

	const model = { instances, parts };

	writeFileSync(cache, JSON.stringify(model));
	return model;
}

const BOARD = { width: 85, depth: 56 };
const CREASE = Math.cos((40 * Math.PI) / 180);
const SIMPLIFY_MM = 0.035;

export function finish(color) {
	const [r, g, b] = color;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);

	if (g > 0.2 && r < 0.02 && b < 0.1) return "mask";
	if (b > 0.8 && r < 0.1) return "blue";
	if (r > 0.8 && b < 0.3 && g > 0.6) return "gold";
	if (r > 0.85 && g > 0.65 && b > 0.4 && b < 0.8) return "cream";
	if (min > 0.84) return "white";
	if (r > 0.35 && g > 0.35 && b < 0.05) return "amber";
	if (g > 0.2 && r < 0.1 && b < 0.1) return "lens";
	if (max >= 0.58) return "nickel";
	if (max >= 0.4 && max - min < 0.12) return "tin";
	if (r > 0.3 && g < 0.25) return "substrate";
	if (g > 0.12 && b > 0.12 && r < 0.06) return "substrate";
	if (r > 0.11 && r - b > 0.06 && max < 0.2)
		return r < 0.13 ? "ceramic" : "fpc";
	if (max > 0.15) return "gray";
	if (max > 0.025) return "epoxy";
	return "plastic";
}

const toScene = (m, x, y, z) => {
	const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
	const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
	const wz = m[2] * x + m[6] * y + m[10] * z + m[14];

	return [wx - BOARD.width / 2, wz, BOARD.depth / 2 - wy];
};

function creased(position, index) {
	const triangles = index.length / 3;
	const normals = new Float32Array(triangles * 3);
	const corners = new Map();
	const key = (v) =>
		`${Math.round(position[v * 3] * 1e4)},${Math.round(position[v * 3 + 1] * 1e4)},${Math.round(position[v * 3 + 2] * 1e4)}`;

	for (let t = 0; t < triangles; t++) {
		const [a, b, c] = [index[t * 3], index[t * 3 + 1], index[t * 3 + 2]];
		const pa = [position[a * 3], position[a * 3 + 1], position[a * 3 + 2]];
		const pb = [position[b * 3], position[b * 3 + 1], position[b * 3 + 2]];
		const pc = [position[c * 3], position[c * 3 + 1], position[c * 3 + 2]];
		const n = cross(sub(pb, pa), sub(pc, pa));

		normals.set(n, t * 3);

		for (const v of [a, b, c]) {
			const k = key(v);
			const list = corners.get(k);

			if (list) list.push(t);
			else corners.set(k, [t]);
		}
	}

	const unit = (t) =>
		normalize([normals[t * 3], normals[t * 3 + 1], normals[t * 3 + 2]]);
	const outPosition = [];
	const outNormal = [];
	const outIndex = [];
	const weld = new Map();

	for (let t = 0; t < triangles; t++) {
		const own = unit(t);

		if (!Number.isFinite(own[0]) || Math.hypot(...own) < 0.5) continue;

		for (let k = 0; k < 3; k++) {
			const v = index[t * 3 + k];
			let sum = [0, 0, 0];

			for (const u of corners.get(key(v))) {
				const other = [normals[u * 3], normals[u * 3 + 1], normals[u * 3 + 2]];

				if (dot(own, normalize(other)) >= CREASE)
					sum = [sum[0] + other[0], sum[1] + other[1], sum[2] + other[2]];
			}

			const n = normalize(sum);
			const id = `${key(v)}|${Math.round(n[0] * 1e3)},${Math.round(n[1] * 1e3)},${Math.round(n[2] * 1e3)}`;
			let to = weld.get(id);

			if (to === undefined) {
				to = outPosition.length / 3;
				weld.set(id, to);
				outPosition.push(
					position[v * 3],
					position[v * 3 + 1],
					position[v * 3 + 2],
				);
				outNormal.push(n[0], n[1], n[2]);
			}

			outIndex.push(to);
		}
	}

	return {
		position: new Float32Array(outPosition),
		normal: new Float32Array(outNormal),
		index: new Uint32Array(outIndex),
	};
}

function simplified(kit, mesh) {
	if (mesh.index.length < 300) return mesh;

	const [index] = kit.MeshoptSimplifier.simplify(
		mesh.index,
		mesh.position,
		3,
		0,
		SIMPLIFY_MM,
		["ErrorAbsolute"],
	);
	const remap = new Map();
	const position = [];
	const normal = [];
	const out = new Uint32Array(index.length);

	for (let i = 0; i < index.length; i++) {
		const v = index[i];
		let to = remap.get(v);

		if (to === undefined) {
			to = position.length / 3;
			remap.set(v, to);
			position.push(...mesh.position.subarray(v * 3, v * 3 + 3));
			normal.push(...mesh.normal.subarray(v * 3, v * 3 + 3));
		}

		out[i] = to;
	}

	return {
		position: new Float32Array(position),
		normal: new Float32Array(normal),
		index: out,
	};
}

function bounds(position) {
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];

	for (let i = 0; i < position.length; i += 3)
		for (let d = 0; d < 3; d++) {
			min[d] = Math.min(min[d], position[i + d]);
			max[d] = Math.max(max[d], position[i + d]);
		}

	return { min, max };
}

const drawing = (x, y) => [x - BOARD.width / 2, y - BOARD.depth / 2];

function inside(box, x0, x1, y0, y1) {
	const [ax, az] = drawing(x0, y0);
	const [bx, bz] = drawing(x1, y1);

	return (
		box.min[0] >= ax - 0.3 &&
		box.max[0] <= bx + 0.3 &&
		box.min[2] >= az - 0.3 &&
		box.max[2] <= bz + 0.3
	);
}

export function bake(kit, model) {
	const pieces = [];

	for (const instance of model.instances)
		for (const group of model.parts[instance.rep] ?? []) {
			const raw = new Float32Array(group.position.length);

			for (let i = 0; i < group.position.length; i += 3)
				raw.set(
					toScene(
						instance.matrix,
						group.position[i],
						group.position[i + 1],
						group.position[i + 2],
					),
					i,
				);

			pieces.push({
				part: instance.rep,
				finish: finish(group.color),
				color: group.color,
				raw,
				index: Uint32Array.from(group.index),
				box: bounds(raw),
			});
		}

	const parts = new Map();

	for (const piece of pieces) {
		const box = parts.get(piece.part) ?? {
			min: [Infinity, Infinity, Infinity],
			max: [-Infinity, -Infinity, -Infinity],
		};

		for (let d = 0; d < 3; d++) {
			box.min[d] = Math.min(box.min[d], piece.box.min[d]);
			box.max[d] = Math.max(box.max[d], piece.box.max[d]);
		}

		parts.set(piece.part, box);
	}

	const top = Math.max(
		...pieces.filter((p) => p.finish === "mask").map((p) => p.box.max[1]),
	);
	const visible = pieces.filter((p) => parts.get(p.part).max[1] > 0.01);
	const led = visible.find(
		(p) =>
			p.finish === "white" &&
			inside(parts.get(p.part), -0.6, 2, 40.5, 45) &&
			parts.get(p.part).max[1] > top,
	);

	if (led) led.finish = "led";

	const highest = (x0, x1, y0, y1, finishes) =>
		Math.max(
			...visible
				.filter(
					(p) =>
						(!finishes || finishes.includes(p.finish)) &&
						inside(p.box, x0, x1, y0, y1),
				)
				.map((p) => p.box.max[1]),
		);
	const ledBox = led ? parts.get(led.part) : null;
	const anchors = {
		top,
		soc: highest(24.4, 41.9, 24.6, 41.9, ["nickel"]),
		rp1: highest(52.2, 64.7, 14.9, 27.2),
		header: highest(7.0, 58.3, 0.6, 6.4, ["gold"]),
		led: ledBox
			? [0, 1, 2].map((d) => (ledBox.min[d] + ledBox.max[d]) / 2)
			: null,
	};

	const byFinish = new Map();
	let before = 0;
	let after = 0;

	for (const piece of visible) {
		const mesh = simplified(kit, creased(piece.raw, piece.index));

		before += piece.index.length / 3;
		after += mesh.index.length / 3;

		const list = byFinish.get(piece.finish) ?? [];

		list.push({ ...mesh, color: piece.color });
		byFinish.set(piece.finish, list);
	}

	return {
		byFinish,
		anchors,
		before,
		after,
		dropped: pieces.length - visible.length,
	};
}

function joined(list) {
	const vertices = list.reduce((a, m) => a + m.position.length / 3, 0);
	const indices = list.reduce((a, m) => a + m.index.length, 0);
	const position = new Float32Array(vertices * 3);
	const normal = new Float32Array(vertices * 3);
	const color = new Float32Array(vertices * 3);
	const index = new Uint32Array(indices);
	let v = 0;
	let i = 0;

	for (const m of list) {
		position.set(m.position, v * 3);
		normal.set(m.normal, v * 3);
		for (let k = 0; k < m.position.length / 3; k++)
			color.set(m.color, (v + k) * 3);
		for (let k = 0; k < m.index.length; k++) index[i + k] = m.index[k] + v;
		v += m.position.length / 3;
		i += m.index.length;
	}

	return { position, normal, color, index };
}

export async function write(kit, baked, output = OUTPUT) {
	const { Document, NodeIO } = kit.core;
	const doc = new Document();
	const buffer = doc.createBuffer();
	const scene = doc.createScene("pi5");
	const root = doc.createNode("board").setExtras({
		source: SOURCE,
		license: "MIT, Copyright (c) 2026 Raspberry Pi Ltd",
		anchors: baked.anchors,
	});

	scene.addChild(root);

	for (const [name, list] of [...baked.byFinish].sort()) {
		const mesh = joined(list);
		const vary = list.some((m) => m.color.join() !== list[0].color.join());
		const primitive = doc
			.createPrimitive()
			.setIndices(
				doc
					.createAccessor()
					.setType("SCALAR")
					.setArray(mesh.index)
					.setBuffer(buffer),
			)
			.setAttribute(
				"POSITION",
				doc
					.createAccessor()
					.setType("VEC3")
					.setArray(mesh.position)
					.setBuffer(buffer),
			)
			.setAttribute(
				"NORMAL",
				doc
					.createAccessor()
					.setType("VEC3")
					.setArray(mesh.normal)
					.setBuffer(buffer),
			)
			.setMaterial(
				doc
					.createMaterial(name)
					.setBaseColorFactor([...list[0].color, 1])
					.setRoughnessFactor(0.6)
					.setMetallicFactor(0),
			);

		if (vary)
			primitive.setAttribute(
				"COLOR_0",
				doc
					.createAccessor()
					.setType("VEC3")
					.setArray(mesh.color)
					.setBuffer(buffer),
			);

		root.addChild(
			doc
				.createNode(name)
				.setMesh(doc.createMesh(name).addPrimitive(primitive)),
		);
	}

	doc.createExtension(kit.extensions.EXTMeshoptCompression).setRequired(true);
	await doc.transform(
		kit.functions.reorder({ encoder: kit.MeshoptEncoder }),
		kit.functions.quantize({
			quantizePosition: 14,
			quantizeNormal: 10,
			quantizeColor: 8,
		}),
	);
	doc
		.getRoot()
		.listExtensionsUsed()
		.find((e) => e.extensionName === "EXT_meshopt_compression")
		?.setEncoderOptions({ method: "filter" });

	await kit.MeshoptEncoder.ready;

	const io = new NodeIO()
		.registerExtensions(kit.extensions.ALL_EXTENSIONS)
		.registerDependencies({ "meshopt.encoder": kit.MeshoptEncoder });
	const bytes = await io.writeBinary(doc);

	writeFileSync(output, bytes);
	return bytes.byteLength;
}

async function main() {
	const kit = await tools();
	const { license } = await source();
	const model = await load(kit);

	await kit.MeshoptSimplifier.ready;

	const baked = bake(kit, model);

	mkdirSync(dirname(OUTPUT), { recursive: true });
	writeFileSync(NOTICE, license);

	const size = await write(kit, baked);
	const facts = {
		source: SOURCE,
		license: "MIT",
		parts: model.instances.length,
		underside: baked.dropped,
		triangles: { before: baked.before, after: baked.after },
		toleranceMm: SIMPLIFY_MM,
		bytes: size,
		anchors: baked.anchors,
	};

	writeFileSync(
		FACTS,
		`export const BOARD_MODEL = ${JSON.stringify(facts)} as const;\n`,
	);
	console.log(JSON.stringify(facts));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
