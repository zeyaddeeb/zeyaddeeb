import "./check.css";

interface CheckProps {
	label: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
}

export function Check({ label, checked, onChange }: CheckProps) {
	return (
		<label className="check">
			<input
				type="checkbox"
				checked={checked}
				onChange={(event) => onChange(event.target.checked)}
				className="check__input sr-only"
			/>
			<span aria-hidden="true" className="check__box">
				<span className="check__mark" />
			</span>
			{label}
		</label>
	);
}
