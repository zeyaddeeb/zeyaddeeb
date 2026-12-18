export function FieldError({ id, message }: { id: string; message?: string }) {
	return (
		<p id={id} role="alert" className="min-h-5 pt-1 text-xs text-red-400">
			{message ?? ""}
		</p>
	);
}
