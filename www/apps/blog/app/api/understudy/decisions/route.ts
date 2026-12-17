import { asDevice, reply } from "@/lib/understudy/http";
import { settledForDevice } from "@/lib/understudy/store";

export async function GET(request: Request) {
	return asDevice(request, async () =>
		reply({ decisions: await settledForDevice() }),
	);
}
