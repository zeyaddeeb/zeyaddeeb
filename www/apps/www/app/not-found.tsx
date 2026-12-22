import { Footer, LifeArrow } from "@zeyaddeeb/ui";
import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { UhOh } from "@/features/kit/uh-oh";

export default function NotFound() {
	return (
		<>
			<SiteHeader />
			<main>
				<section className="notice" aria-labelledby="nf-title">
					<div className="container notice__grid">
						<h1 id="nf-title" className="notice__eyebrow">
							404 / Nothing at this address
						</h1>
						<UhOh />
						<p className="notice__line">
							The page isn’t here, and neither is that arch. The rest of the
							corner is.{" "}
							<Link href="/" className="notice__link">
								Back to the start{" "}
								<span aria-hidden="true">
									<LifeArrow direction="right" />
								</span>
							</Link>
						</p>
					</div>
				</section>
			</main>
			<Footer className="site-footer" />
		</>
	);
}
