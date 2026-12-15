import {
	AdditiveBlending,
	Box3,
	BoxGeometry,
	type BufferGeometry,
	CanvasTexture,
	CatmullRomCurve3,
	Color,
	CylinderGeometry,
	DirectionalLight,
	DynamicDrawUsage,
	EdgesGeometry,
	Group,
	HemisphereLight,
	InstancedMesh,
	LatheGeometry,
	LineBasicMaterial,
	LineSegments,
	type Material,
	Matrix4,
	Mesh,
	MeshBasicMaterial,
	MeshPhysicalMaterial,
	type MeshPhysicalMaterialParameters,
	NeutralToneMapping,
	Object3D,
	PCFShadowMap,
	PerspectiveCamera,
	PlaneGeometry,
	Quaternion,
	RingGeometry,
	Scene,
	SphereGeometry,
	Sprite,
	SpriteMaterial,
	SRGBColorSpace,
	type Texture,
	TubeGeometry,
	Vector2,
	Vector3,
	WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { environmentFrom } from "@/lib/three/environment";
import { warmUp } from "@/lib/three/warm-up";

export const MODEL_URL = "/pi/pi5.glb";

export const BOARD = { width: 85, depth: 56 } as const;

const HEADER_PIN_ONE = { x: 8.4, y: 4.8 } as const;
const PITCH = 2.54;
const HEADER_BASE = 3.9;
const SOC = { x0: 24.7, x1: 41.6, y0: 24.8, y1: 41.7 } as const;

export function headerPin(n: number) {
	const column = Math.floor((n - 1) / 2);
	const odd = n % 2 === 1;

	return {
		x: HEADER_PIN_ONE.x + PITCH * column,
		y: odd ? HEADER_PIN_ONE.y : HEADER_PIN_ONE.y - PITCH,
	};
}

const LINK_PATH: [number, number][] = [
	[41.6, 30.2],
	[46.4, 30.2],
	[50.6, 27.6],
	[53.6, 27.6],
];

const UP = new Vector3(0, 1, 0);
const FILL = { x: 0.95, y: 0.92 } as const;
const NEAREST = 20;

const X = (x: number) => x - BOARD.width / 2;
const Z = (y: number) => y - BOARD.depth / 2;

export interface Packet {
	at: number;
	kind: 0 | 1 | 2;
}

export interface BoardState {
	led: number;
	act: number;
	txd: number;
	link: number;
	packets: Packet[];
	cores: number[];
}

export interface Anchor {
	id: "soc" | "rp1" | "link" | "led" | "act" | "header";
	x: number;
	y: number;
}

export interface BoardPalette {
	red: string;
	yellow: string;
	blue: string;
	green: string;
	paper: string;
}

interface ModelAnchors {
	top: number;
	soc: number;
	rp1: number;
	header: number;
	led: [number, number, number] | null;
}

const FINISHES: Record<string, MeshPhysicalMaterialParameters> = {
	mask: {
		color: "#0f5a35",
		roughness: 0.5,
		clearcoat: 0.55,
		clearcoatRoughness: 0.4,
	},
	nickel: { color: "#d4d6d8", metalness: 1, roughness: 0.3 },
	tin: { color: "#b4b8bc", metalness: 1, roughness: 0.42 },
	gold: { color: "#e2b25c", metalness: 1, roughness: 0.28 },
	blue: { color: "#2b6bd6", roughness: 0.45 },
	white: { color: "#efebe3", roughness: 0.55 },
	cream: { color: "#e6dcc0", roughness: 0.6 },
	plastic: { color: "#161616", roughness: 0.5 },
	epoxy: { color: "#232323", roughness: 0.62 },
	gray: { color: "#4f4f4f", roughness: 0.6 },
	ceramic: { color: "#8a6c50", roughness: 0.72 },
	fpc: { color: "#3a2b22", roughness: 0.6 },
	substrate: { color: "#4b3b26", roughness: 0.65 },
	amber: { color: "#8a7a1a", roughness: 0.3 },
	lens: { color: "#2a5a2a", roughness: 0.3 },
};

function offsetPolyline(points: [number, number][], distance: number) {
	return points.map((p, i) => {
		const prev = points[Math.max(0, i - 1)];
		const next = points[Math.min(points.length - 1, i + 1)];
		const dx = next[0] - prev[0];
		const dy = next[1] - prev[1];
		const length = Math.hypot(dx, dy) || 1;

		return [
			p[0] - (dy / length) * distance,
			p[1] + (dx / length) * distance,
		] as [number, number];
	});
}

function glowTexture() {
	const size = 128;
	const canvas = document.createElement("canvas");

	canvas.width = size;
	canvas.height = size;

	const ctx = canvas.getContext("2d");

	if (ctx) {
		const gradient = ctx.createRadialGradient(
			size / 2,
			size / 2,
			0,
			size / 2,
			size / 2,
			size / 2,
		);

		gradient.addColorStop(0, "rgba(255,255,255,1)");
		gradient.addColorStop(0.18, "rgba(255,255,255,0.55)");
		gradient.addColorStop(0.45, "rgba(255,255,255,0.16)");
		gradient.addColorStop(1, "rgba(255,255,255,0)");
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, size, size);
	}

	const texture = new CanvasTexture(canvas);

	texture.colorSpace = SRGBColorSpace;
	return texture;
}

function readAnchors(value: unknown): ModelAnchors | null {
	if (!value || typeof value !== "object") return null;

	const a = value as Record<string, unknown>;
	const num = (v: unknown) => (typeof v === "number" ? v : Number.NaN);
	const led = Array.isArray(a.led) && a.led.length === 3 ? a.led : null;
	const parsed = {
		top: num(a.top),
		soc: num(a.soc),
		rp1: num(a.rp1),
		header: num(a.header),
		led: led ? (led.map(num) as [number, number, number]) : null,
	};

	return [parsed.top, parsed.soc, parsed.rp1, parsed.header].every(
		Number.isFinite,
	)
		? parsed
		: null;
}

export class BoardScene {
	private readonly renderer: WebGLRenderer;
	private readonly scene = new Scene();
	private readonly camera = new PerspectiveCamera(24, 1, 1, 1000);
	private readonly root = new Group();
	private readonly geometries: BufferGeometry[] = [];
	private readonly materials: Material[] = [];
	private readonly textures: Texture[] = [];
	private readonly palette: BoardPalette;
	private readonly colors: { write: Color; read: Color };
	private readonly anchors: { id: Anchor["id"]; at: Vector3 }[] = [];
	private readonly key: DirectionalLight;
	private readonly glow: Texture;
	private live: {
		led: MeshPhysicalMaterial;
		ledHalo: SpriteMaterial;
		act: MeshPhysicalMaterial | null;
		actHalo: SpriteMaterial;
		txd: MeshBasicMaterial;
		lanes: MeshBasicMaterial;
		cores: MeshBasicMaterial[];
		packets: InstancedMesh;
		curve: CatmullRomCurve3;
	} | null = null;
	private corners = new Float32Array();
	private readonly center = new Vector3();
	private width = 1;
	private height = 1;
	private signature = "";
	private ready = false;
	private readonly closing = new AbortController();

	constructor(canvas: HTMLCanvasElement, palette: BoardPalette) {
		this.palette = palette;
		this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
		this.renderer.debug.checkShaderErrors =
			process.env.NODE_ENV !== "production";
		this.renderer.setClearColor(0x000000, 0);
		this.renderer.outputColorSpace = SRGBColorSpace;
		this.renderer.toneMapping = NeutralToneMapping;
		this.renderer.toneMappingExposure = 1.05;
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = PCFShadowMap;
		this.renderer.shadowMap.autoUpdate = false;
		this.scene.add(this.root);
		this.colors = {
			write: new Color(palette.yellow),
			read: new Color(palette.red),
		};

		this.scene.add(new HemisphereLight(0xffffff, 0x1c1c1a, 0.45));
		this.key = new DirectionalLight(0xfff6ea, 2.1);
		this.key.position.set(-45, 110, 60);
		this.key.castShadow = true;
		this.key.shadow.mapSize.set(2048, 2048);
		this.key.shadow.camera.left = -60;
		this.key.shadow.camera.right = 60;
		this.key.shadow.camera.top = 60;
		this.key.shadow.camera.bottom = -60;
		this.key.shadow.camera.near = 40;
		this.key.shadow.camera.far = 260;
		this.key.shadow.bias = -0.0004;
		this.key.shadow.normalBias = 0.03;
		this.scene.add(this.key);

		this.glow = glowTexture();
		this.textures.push(this.glow);

		void this.load();
	}

	private async light() {
		const room = new RoomEnvironment();
		const environment = await environmentFrom(this.renderer, room, 0.04);

		room.dispose();

		if (this.closing.signal.aborted) {
			environment.dispose();

			return;
		}

		this.textures.push(environment.texture);
		this.scene.environment = environment.texture;
		this.scene.environmentIntensity = 0.75;
	}

	private async load() {
		const loader = new GLTFLoader();

		loader.setMeshoptDecoder(MeshoptDecoder);

		try {
			const [gltf] = await Promise.all([
				loader.loadAsync(MODEL_URL),
				this.light(),
			]);

			if (this.closing.signal.aborted) return;

			const board = gltf.scene.getObjectByName("board") ?? gltf.scene;
			const anchors = readAnchors(board.userData?.anchors);

			if (!anchors) return;

			gltf.scene.traverse((node) => {
				if (!(node instanceof Mesh)) return;

				const name = (node.material as Material).name;
				const old = node.material as Material;
				const material =
					name === "led"
						? new MeshPhysicalMaterial({
								color: "#f4f6f0",
								roughness: 0.25,
								emissive: new Color(this.palette.green),
								emissiveIntensity: 0,
							})
						: new MeshPhysicalMaterial(FINISHES[name] ?? FINISHES.gray);

				material.name = name;
				old.dispose();
				node.material = material;
				node.castShadow = name !== "mask";
				node.receiveShadow = true;
				this.materials.push(material);
				this.geometries.push(node.geometry);
			});

			this.root.add(gltf.scene);
			this.overlays(anchors, gltf.scene);
			this.frame();
			await this.warm();
			this.ready = !this.closing.signal.aborted;
			this.signature = "";
		} catch {
			this.live = null;
		}
	}

	private async warm() {
		const packets = this.live?.packets;

		if (!packets) return;

		packets.setMatrixAt(0, new Matrix4());
		packets.setColorAt(0, this.colors.write);
		packets.count = 1;
		this.place(0);
		await warmUp({
			renderer: this.renderer,
			scene: this.scene,
			camera: this.camera,
			signal: this.closing.signal,
		});
		packets.count = 0;
	}

	private overlays(anchors: ModelAnchors, model: Object3D) {
		const top = anchors.top;
		const additive = (color: string, opacity = 0) =>
			this.basic({
				color: new Color(color),
				transparent: true,
				opacity,
				blending: AdditiveBlending,
				depthWrite: false,
			});

		const cores: MeshBasicMaterial[] = [];
		const outline = new LineBasicMaterial({
			color: new Color(this.palette.paper),
			transparent: true,
			opacity: 0.22,
		});

		this.materials.push(outline);

		const cx = (SOC.x0 + SOC.x1) / 2;
		const cy = (SOC.y0 + SOC.y1) / 2;
		const pad = 5.4;
		const gap = 1.1;

		for (let i = 0; i < 4; i++) {
			const material = additive(this.palette.paper);
			const px = cx + (i % 2 === 0 ? -1 : 1) * (pad / 2 + gap / 2);
			const py = cy + (i < 2 ? -1 : 1) * (pad / 2 + gap / 2);
			const plane = this.track(new PlaneGeometry(pad, pad));

			plane.rotateX(-Math.PI / 2);

			const mesh = new Mesh(plane, material);

			mesh.position.set(X(px), anchors.soc + 0.03, Z(py));
			mesh.renderOrder = 2;
			this.root.add(mesh);

			const edges = new LineSegments(
				this.track(new EdgesGeometry(plane)),
				outline,
			);

			edges.position.copy(mesh.position);
			this.root.add(edges);
			cores.push(material);
		}

		const lanes = additive(this.palette.yellow, 0.1);

		for (let lane = 0; lane < 4; lane++) {
			const points = offsetPolyline(LINK_PATH, (lane - 1.5) * 0.7).map(
				([x, y]) => new Vector3(X(x), top + 0.04, Z(y)),
			);

			this.mesh(
				new TubeGeometry(
					new CatmullRomCurve3(points, false, "catmullrom", 0.2),
					48,
					0.14,
					5,
					false,
				),
				lanes,
			).renderOrder = 2;
		}

		const curve = new CatmullRomCurve3(
			LINK_PATH.map(([x, y]) => new Vector3(X(x), top + 0.5, Z(y))),
			false,
			"catmullrom",
			0.2,
		);
		const packets = new InstancedMesh(
			this.track(new SphereGeometry(0.55, 12, 8).scale(1, 0.7, 2.4)),
			this.basic({ color: 0xffffff }),
			48,
		);

		packets.instanceMatrix.setUsage(DynamicDrawUsage);
		packets.count = 0;
		this.root.add(packets);

		const txdPin = headerPin(8);
		const txd = additive(this.palette.blue);
		const ring = this.track(new RingGeometry(0.55, 1.25, 24));

		ring.rotateX(-Math.PI / 2);

		const ringMesh = new Mesh(ring, txd);

		ringMesh.position.set(X(txdPin.x), HEADER_BASE + 0.03, Z(txdPin.y));
		this.root.add(ringMesh);

		const status = model.getObjectByName("led");
		const act =
			status instanceof Mesh && status.material instanceof MeshPhysicalMaterial
				? status.material
				: null;

		const ledAt = anchors.led
			? new Vector3(...anchors.led)
			: new Vector3(X(0.9), top + 0.5, Z(42.7));
		const actHalo = this.halo(this.palette.green, ledAt, 7);
		const led = this.circuit(anchors);
		const ledHalo = this.halo(
			this.palette.red,
			led.center.clone().add(new Vector3(0, 3.4, 0)),
			16,
		);

		this.live = {
			led: led.material,
			ledHalo,
			act,
			actHalo,
			txd,
			lanes,
			cores,
			packets,
			curve,
		};

		this.anchors.length = 0;
		this.anchors.push(
			{ id: "soc", at: new Vector3(X(cx), anchors.soc, Z(SOC.y1)) },
			{ id: "rp1", at: new Vector3(X(58.5), anchors.rp1, Z(14.9)) },
			{ id: "link", at: new Vector3(X(47.5), top, Z(30.2)) },
			{ id: "led", at: led.center.clone().add(new Vector3(-3, 6, 0)) },
			{ id: "act", at: ledAt.clone().add(new Vector3(-1.2, 0, 0)) },
			{ id: "header", at: new Vector3(X(50), anchors.header, Z(1.0)) },
		);
	}

	private circuit(anchors: ModelAnchors) {
		const signal = headerPin(11);
		const ground = headerPin(9);
		const housingTop = HEADER_BASE + 12.5;
		const black = this.physical({ color: "#151515", roughness: 0.55 });
		const redWire = this.physical({ color: "#8f1d16", roughness: 0.5 });
		const blackWire = this.physical({ color: "#1d1d1d", roughness: 0.5 });
		const leg = this.physical({
			color: "#c9ccd0",
			metalness: 1,
			roughness: 0.3,
		});

		for (const p of [signal, ground]) {
			const housing = this.mesh(
				new BoxGeometry(2.45, housingTop - HEADER_BASE, 2.45),
				black,
				new Vector3(X(p.x), (HEADER_BASE + housingTop) / 2, Z(p.y)),
			);

			housing.castShadow = true;
		}

		const center = new Vector3(X(-7), anchors.top + 7, Z(7));
		const anode = center.clone().add(new Vector3(1.27, -1, 0));
		const cathode = center.clone().add(new Vector3(-1.27, -1, 0));

		for (const end of [anode, cathode])
			this.mesh(
				new CylinderGeometry(0.23, 0.23, 3.2, 8),
				leg,
				end.clone().add(new Vector3(0, -0.6, 0)),
			);

		const resistorFrom = new Vector3(
			X(signal.x - 6),
			housingTop + 3.2,
			Z(signal.y + 0.6),
		);
		const resistorTo = new Vector3(
			X(signal.x - 11.5),
			housingTop + 1.6,
			Z(signal.y + 1.2),
		);

		this.wire(
			[
				new Vector3(X(signal.x), housingTop, Z(signal.y)),
				new Vector3(X(signal.x) - 0.4, housingTop + 2.6, Z(signal.y + 0.2)),
				resistorFrom,
			],
			redWire,
		);
		this.wire(
			[
				resistorTo,
				anode.clone().add(new Vector3(2.5, 2, 0.6)),
				anode.clone().add(new Vector3(0, -2.2, 0)),
			],
			redWire,
		);
		this.wire(
			[
				new Vector3(X(ground.x), housingTop, Z(ground.y)),
				new Vector3(X(ground.x) - 0.6, housingTop + 1.8, Z(ground.y + 1)),
				new Vector3(X(ground.x - 9), housingTop - 1.5, Z(ground.y + 2.6)),
				cathode.clone().add(new Vector3(0.6, -0.5, 1.6)),
				cathode.clone().add(new Vector3(0, -2.2, 0)),
			],
			blackWire,
		);

		const resistor = this.mesh(
			new CylinderGeometry(0.85, 0.85, 4.2, 16),
			this.physical({ color: "#cfb88f", roughness: 0.6 }),
			resistorFrom.clone().lerp(resistorTo, 0.5),
		);

		resistor.quaternion.copy(
			new Quaternion().setFromUnitVectors(
				new Vector3(0, 1, 0),
				resistorTo.clone().sub(resistorFrom).normalize(),
			),
		);
		resistor.castShadow = true;

		const material = this.physical({
			color: "#7a1a14",
			roughness: 0.18,
			clearcoat: 1,
			clearcoatRoughness: 0.1,
			transparent: true,
			opacity: 0.9,
			emissive: new Color(this.palette.red),
			emissiveIntensity: 0,
		});
		const profile = [
			new Vector2(0, 0),
			new Vector2(2.9, 0),
			new Vector2(2.9, 1),
			new Vector2(2.5, 1),
			new Vector2(2.5, 5.6),
		];

		for (let i = 1; i <= 10; i++) {
			const a = (i / 10) * (Math.PI / 2);

			profile.push(new Vector2(2.5 * Math.cos(a), 5.6 + 2.5 * Math.sin(a)));
		}

		const body = this.mesh(new LatheGeometry(profile, 32), material, center);

		body.castShadow = true;

		return { material, center };
	}

	private track<T extends BufferGeometry>(geometry: T) {
		this.geometries.push(geometry);
		return geometry;
	}

	private physical(options: MeshPhysicalMaterialParameters) {
		const material = new MeshPhysicalMaterial(options);

		this.materials.push(material);
		return material;
	}

	private basic(options: ConstructorParameters<typeof MeshBasicMaterial>[0]) {
		const material = new MeshBasicMaterial(options);

		this.materials.push(material);
		return material;
	}

	private mesh(geometry: BufferGeometry, material: Material, at?: Vector3) {
		const mesh = new Mesh(this.track(geometry), material);

		if (at) mesh.position.copy(at);
		this.root.add(mesh);
		return mesh;
	}

	private halo(color: string, at: Vector3, size: number) {
		const material = new SpriteMaterial({
			map: this.glow,
			color: new Color(color),
			transparent: true,
			opacity: 0,
			blending: AdditiveBlending,
			depthWrite: false,
			depthTest: false,
		});
		const sprite = new Sprite(material);

		this.materials.push(material);
		sprite.position.copy(at);
		sprite.scale.set(size, size, 1);
		sprite.renderOrder = 3;
		this.root.add(sprite);
		return material;
	}

	private wire(points: Vector3[], material: Material) {
		const curve = new CatmullRomCurve3(points, false, "catmullrom", 0.5);

		this.mesh(new TubeGeometry(curve, 40, 0.5, 8, false), material).castShadow =
			true;
	}

	resize(width: number, height: number, ratio: number) {
		if (
			width === this.width &&
			height === this.height &&
			this.renderer.getPixelRatio() === ratio
		)
			return;

		this.width = Math.max(1, width);
		this.height = Math.max(1, height);
		this.renderer.setPixelRatio(ratio);
		this.renderer.setSize(this.width, this.height, false);
		this.camera.aspect = this.width / this.height;
		this.camera.updateProjectionMatrix();
		this.signature = "";
	}

	private frame() {
		const box = new Box3();
		const point = new Vector3();
		const samples: number[] = [];

		this.root.updateMatrixWorld(true);
		this.root.traverse((node) => {
			if (!(node instanceof Mesh)) return;

			box.expandByObject(node, true);

			const position = node.geometry.getAttribute("position");
			const step = Math.max(1, Math.floor(position.count / 400));

			for (let i = 0; i < position.count; i += step)
				samples.push(
					...point
						.fromBufferAttribute(position, i)
						.applyMatrix4(node.matrixWorld),
				);
		});

		box.getCenter(this.center);

		const { x, y, z } = this.center;

		this.corners = Float32Array.from(
			samples,
			(value, i) => value - [x, y, z][i % 3],
		);
	}

	private place(yaw: number) {
		const elevation = (44 * Math.PI) / 180;
		const azimuth = (-16 * Math.PI) / 180 + yaw;
		const direction = new Vector3(
			Math.cos(elevation) * Math.sin(azimuth),
			Math.sin(elevation),
			Math.cos(elevation) * Math.cos(azimuth),
		);
		const right = new Vector3().crossVectors(UP, direction).normalize();
		const up = new Vector3().crossVectors(direction, right);
		const tall = Math.tan((this.camera.fov * Math.PI) / 360) * FILL.y;
		const wide =
			Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect * FILL.x;
		const { corners } = this;
		let distance = NEAREST;

		for (let i = 0; i < corners.length; i += 3) {
			const x = corners[i];
			const y = corners[i + 1];
			const z = corners[i + 2];
			const ahead = x * direction.x + y * direction.y + z * direction.z;
			const across = Math.abs(x * right.x + y * right.y + z * right.z);
			const above = Math.abs(x * up.x + y * up.y + z * up.z);

			distance = Math.max(
				distance,
				ahead + across / wide,
				ahead + above / tall,
			);
		}

		this.camera.position.copy(this.center).addScaledVector(direction, distance);
		this.camera.lookAt(this.center);
		this.camera.updateMatrixWorld();
	}

	draw(state: BoardState, yaw: number): Anchor[] | null {
		const live = this.live;

		if (!live || !this.ready) return null;

		const key = [
			state.led.toFixed(2),
			state.act.toFixed(2),
			state.txd.toFixed(2),
			state.link.toFixed(2),
			state.cores.map((c) => c.toFixed(2)).join(""),
			state.packets.map((p) => `${p.kind}${p.at.toFixed(3)}`).join(","),
			yaw.toFixed(4),
			this.width,
			this.height,
		].join("|");

		if (key === this.signature) return null;

		this.signature = key;
		live.led.emissiveIntensity = 0.05 + state.led * 3.2;
		live.ledHalo.opacity = state.led * 0.55;
		if (live.act) live.act.emissiveIntensity = state.act * 3.4;
		live.actHalo.opacity = state.act * 0.7;
		live.txd.opacity = state.txd * 0.85;
		live.lanes.opacity = 0.1 + state.link * 0.75;
		live.cores.forEach((m, i) => {
			m.opacity = (state.cores[i] ?? 0) * 0.32;
		});

		const placer = new Object3D();
		const count = Math.min(state.packets.length, 48);
		const tangent = new Vector3();

		for (let i = 0; i < count; i++) {
			const packet = state.packets[i];
			const at = Math.min(1, Math.max(0, packet.at));

			placer.position.copy(live.curve.getPointAt(at));
			live.curve.getTangentAt(at, tangent);
			placer.rotation.set(0, Math.atan2(tangent.x, tangent.z), 0);
			placer.updateMatrix();
			live.packets.setMatrixAt(i, placer.matrix);
			live.packets.setColorAt(
				i,
				packet.kind === 0 ? this.colors.write : this.colors.read,
			);
		}

		live.packets.count = count;
		live.packets.instanceMatrix.needsUpdate = true;
		if (live.packets.instanceColor)
			live.packets.instanceColor.needsUpdate = true;

		this.place(yaw);
		this.renderer.render(this.scene, this.camera);

		const projected = new Vector3();

		return this.anchors.map(({ id, at }) => {
			projected.copy(at).project(this.camera);

			return {
				id,
				x: ((projected.x + 1) / 2) * this.width,
				y: ((1 - projected.y) / 2) * this.height,
			};
		});
	}

	dispose() {
		this.closing.abort();
		for (const g of this.geometries) g.dispose();
		for (const m of this.materials) m.dispose();
		for (const t of this.textures) t.dispose();
		this.live?.packets.dispose();
		this.renderer.dispose();
	}
}
