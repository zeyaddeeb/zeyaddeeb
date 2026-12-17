import { proposals } from "@zeyaddeeb/understudy";
import { asDevice, parseBody, reply } from "@/lib/understudy/http";
import { receive } from "@/lib/understudy/store";

export async function POST(request: Request) {
	return asDevice(request, async () => {
		const body = await parseBody(request, proposals);

		if ("error" in body) return body.error;

		return reply({ received: await receive(body.data.items) });
	});
}
