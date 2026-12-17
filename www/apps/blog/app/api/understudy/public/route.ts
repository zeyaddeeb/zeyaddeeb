import { pageNumber } from "@zeyaddeeb/ui/seo";
import type { NextRequest } from "next/server";
import { publicView } from "@/lib/understudy/store";

export async function GET(request: NextRequest) {
	const page = pageNumber(
		request.nextUrl.searchParams.get("page") ?? undefined,
	);

	try {
		return Response.json(await publicView(page), {
			headers: {
				"Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
			},
		});
	} catch (error) {
		console.error("understudy public view:", error);

		return Response.json(
			{ error: "Unavailable" },
			{ status: 503, headers: { "Cache-Control": "no-store" } },
		);
	}
}
