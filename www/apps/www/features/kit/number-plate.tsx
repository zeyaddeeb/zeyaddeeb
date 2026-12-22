import { number } from "@/features/catalog/catalog";

export function NumberPlate({
	n,
	href,
	className,
}: {
	n: number;
	href: string;
	className?: string;
}) {
	return (
		<span
			className={className ? `plate ${className}` : "plate"}
			data-accent={n % 3}
			data-kit={`number:${href}`}
			aria-hidden="true"
		>
			{number(n)}
		</span>
	);
}
