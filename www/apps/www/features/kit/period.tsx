export function Period() {
	return <span className="period" data-kit="period" aria-hidden="true" />;
}

export function Stopped({ children }: { children: string }) {
	const cut = children.lastIndexOf(" ") + 1;

	return (
		<>
			{cut > 0 ? <span>{children.slice(0, cut)}</span> : null}
			<span className="period__word">
				<span>{children.slice(cut)}</span>
				<Period />
			</span>
		</>
	);
}
