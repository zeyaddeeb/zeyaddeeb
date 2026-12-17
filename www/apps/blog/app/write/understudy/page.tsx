import { pageNumber } from "@zeyaddeeb/ui/seo";
import { Review } from "@/features/understudy/review";
import { AccessDenied } from "@/features/write/write-notice";
import { requireAdminPage } from "@/lib/session";
import {
	awaiting,
	currentStatus,
	devices,
	queue,
	showcase,
} from "@/lib/understudy/store";

const QUEUE = 30;
const PUBLISHED_PAGE = 10;

interface PageProps {
	searchParams: Promise<{ page?: string }>;
}

export default async function UnderstudyPage({ searchParams }: PageProps) {
	const user = await requireAdminPage();

	if (!user) return <AccessDenied />;

	const page = pageNumber((await searchParams).page);
	const [items, decided, published, machines, status] = await Promise.all([
		queue(QUEUE),
		awaiting(),
		showcase(page, PUBLISHED_PAGE),
		devices(),
		currentStatus(),
	]);

	return (
		<Review
			user={user}
			items={items}
			decided={decided}
			published={published}
			devices={machines}
			status={status}
		/>
	);
}
