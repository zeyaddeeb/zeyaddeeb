import init, {
	MonkeysList,
	monkeys_judge,
	monkeys_read,
} from "@zeyaddeeb/wasm";
import {
	type FromWorker,
	type Judged,
	LIST_DIGITS,
	type Ran,
	type RowView,
	SPAN,
	type ToWorker,
} from "./protocol";
import type { Reading } from "./reading";

const scope = self as unknown as {
	postMessage: (message: FromWorker) => void;
	onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};

let list: MonkeysList | null = null;
let far: Map<number, { from: number; bits: string }> | null = null;

const ready = init().then(() => {
	list = new MonkeysList(LIST_DIGITS);
	scope.postMessage({ type: "ready", rows: list.rows() });
	return list;
});

async function farRows() {
	if (far) return far;
	const { FAR } = await import("./far-data");
	far = new Map(
		FAR.rows.map((row, i) => [
			row,
			{ from: Math.max(1, row - FAR.reach), bits: FAR.bits[i] },
		]),
	);
	return far;
}

async function filled(rows: RowView[], first: number) {
	if (!rows.some((r) => r.cells.includes("?"))) return rows;
	const known = await farRows();

	return rows.map((r) => {
		const block = known.get(Number(r.row));
		if (!block) return r;
		const cells = [...r.cells]
			.map((c, i) => {
				if (c !== "?") return c;
				return block.bits[first + i - block.from] ?? "?";
			})
			.join("");
		return { ...r, cells };
	});
}

function judge(digits: string, all: MonkeysList): Judged {
	const reading = JSON.parse(monkeys_read(digits)) as Reading;
	if (!reading.complete) return { verdict: "malformed" };
	if (!reading.machine) return { verdict: "clash" };
	const judged = JSON.parse(monkeys_judge(digits)) as Omit<Ran, "below">;
	const below =
		judged.verdict === "satisfactory" && digits.length <= LIST_DIGITS
			? all.below(digits) || null
			: null;
	return { ...judged, below };
}

scope.onmessage = (event) => {
	const message = event.data;

	ready
		.then(async (all) => {
			if (message.type === "window") {
				const rows = JSON.parse(
					all.window(String(message.first), SPAN, String(message.first), SPAN),
				) as RowView[];
				scope.postMessage({
					type: "window",
					id: message.id,
					first: message.first,
					rows: await filled(rows, message.first),
				});
				return;
			}

			scope.postMessage({
				type: "judge",
				id: message.id,
				digits: message.digits,
				judged: judge(message.digits, all),
			});
		})
		.catch((error: unknown) =>
			scope.postMessage({ type: "error", message: String(error) }),
		);
};
