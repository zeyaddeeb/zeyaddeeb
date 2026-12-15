import { writeFileSync } from "node:fs";
import { pack, search } from "../features/reward/hall/deal";

const out = new URL("../features/reward/hall/deal-data.ts", import.meta.url);

writeFileSync(
	out,
	`export const DEAL =\n\t${JSON.stringify(pack(search()))};\n`,
);
