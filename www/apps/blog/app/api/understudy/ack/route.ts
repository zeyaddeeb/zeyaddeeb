import { acknowledged } from "@zeyaddeeb/understudy";
import { asDevice, parseBody, reply } from "@/lib/understudy/http";
import { acknowledge } from "@/lib/understudy/store";

export async function POST(request: Request) {
	return asDevice(request, async () => {
		const body = await parseBody(request, acknowledged);

		if ("error" in body) return body.error;

		return reply({ acknowledged: await acknowledge(body.data.ids) });
	});
}
