import init, { Crowd } from "@zeyaddeeb/wasm";
import { BUDGET, MAX_TERMS, type Tally, type Tile, votes } from "./model";
import type {
	Edit,
	FromWorker,
	Ghost,
	Picked,
	Picture,
	Round,
	Slot,
	ToWorker,
} from "./protocol";

const TILE_MIN = 7;
const GHOST_MIN = 6;
const LEADERS = 3;

const scope = self as unknown as {
	postMessage: (message: FromWorker, transfer?: Transferable[]) => void;
	onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};

interface View {
	size: number;
	res: number;
}

const views: [View, View] = [
	{ size: 0, res: 0 },
	{ size: 0, res: 0 },
];
const terms: number[] = [];
const guesses: Round["guesses"] = [];
let palette = new Uint32Array();
let version = 0;

const crowd = init().then(() => new Crowd(BUDGET));

const parsed = (json: string) => JSON.parse(json || "[]") as Tile[];

function read(made: Crowd): Tally {
	return {
		terms: [...terms],
		votes: votes(made.bet()),
		fitting: made.guess_count(),
		silent: made.silent_count(),
		considered: made.considered(),
		silentMass: made.silent(),
		answeredMass: made.answered(),
		unexplored: made.unexplored(),
	};
}

function apply(made: Crowd, edit: Edit) {
	if (edit.op === "clear") {
		made.clear();
		terms.length = 0;
		guesses.length = 0;
		return;
	}

	if (edit.op === "pop") {
		if (terms.length === 0) return;

		made.pop();
		terms.pop();
		guesses.pop();
		return;
	}

	if (terms.length >= MAX_TERMS) return;

	const before = votes(made.bet())[0] ?? null;

	if (!made.push(edit.value)) return;

	terms.push(edit.value);
	guesses.push(before);
}

async function paint(made: Crowd, slot: Slot): Promise<Picture | null> {
	const { size, res } = views[slot];

	if (size <= 0 || res <= 0) return null;

	const bytes = made.paint(slot, res, res, slot, palette);
	const pixels = new Uint8ClampedArray(
		bytes.buffer as ArrayBuffer,
		bytes.byteOffset,
		bytes.length,
	);
	const hasData = terms.length > 0;
	const unit = res / size;
	const picture = {
		version,
		res,
		hasData,
		tiles: parsed(made.tiles(slot, TILE_MIN * unit)),
		leaders: slot === 0 && hasData ? parsed(made.leaders(slot, LEADERS)) : [],
		ghosts:
			slot === 0 && !hasData
				? parsed(made.tiles(slot, GHOST_MIN * unit)).map((tile) =>
						share([tile.x, tile.y, tile.w, tile.h], res),
					)
				: [],
	};

	return {
		...picture,
		image: await createImageBitmap(new ImageData(pixels, res, res)),
	};
}

function share(rect: ArrayLike<number>, res: number): Ghost {
	const [x = 0, y = 0, w = 0, h = 0] = Array.from(rect, (v) => v / res);

	return { x, y, w, h };
}

function pick(
	made: Crowd,
	{ slot, x, y }: Extract<ToWorker, { type: "pick" }>,
): Picked | null {
	const { res } = views[slot];
	const found = res > 0 ? made.pick(slot, x * res, y * res) : "";

	if (!found) return null;

	const tile = JSON.parse(found) as Tile;
	const place = (at: Slot) =>
		share(made.locate(at, tile.id), Math.max(1, views[at].res));

	return { tile, places: [place(0), place(1)] };
}

async function answer(message: ToWorker) {
	const made = await crowd;

	if (message.type === "pick") {
		scope.postMessage({
			type: "picked",
			id: message.id,
			picked: pick(made, message),
		});
		return;
	}

	if (message.type === "size") {
		views[message.slot] = { size: message.size, res: message.res };

		const picture = await paint(made, message.slot);

		if (picture)
			scope.postMessage({ type: "picture", slot: message.slot, picture }, [
				picture.image,
			]);
		return;
	}

	if (message.type === "open") palette = new Uint32Array(message.palette);
	else {
		for (const edit of message.edits) apply(made, edit);
		version += 1;
	}

	const pictures: [Picture | null, Picture | null] = [
		await paint(made, 0),
		await paint(made, 1),
	];

	scope.postMessage(
		{
			type: "round",
			round: { version, tally: read(made), guesses: [...guesses] },
			pictures,
		},
		pictures.flatMap((picture) => (picture ? [picture.image] : [])),
	);
}

let queue: Promise<void> = Promise.resolve();

scope.onmessage = ({ data }) => {
	queue = queue
		.then(() => answer(data))
		.catch(() => scope.postMessage({ type: "error" }));
};
