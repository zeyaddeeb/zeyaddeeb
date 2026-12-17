import { status } from "@zeyaddeeb/understudy";
import { asDevice, parseBody, reply } from "@/lib/understudy/http";
import { putStatus } from "@/lib/understudy/store";

export async function PUT(request: Request) {
	return asDevice(request, async () => {
		const body = await parseBody(request, status);

		if ("error" in body) return body.error;

		await putStatus(body.data);

		return reply({ ok: true });
	});
}
