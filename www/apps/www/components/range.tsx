import type { ComponentProps, CSSProperties } from "react";
import "./range.css";

type RangeProps = Omit<
	ComponentProps<"input">,
	"type" | "value" | "min" | "max"
> & {
	value: number;
	min: number;
	max: number;
};

export function Range({
	value,
	min,
	max,
	className,
	style,
	...props
}: RangeProps) {
	const at = max > min ? (value - min) / (max - min) : 0;

	return (
		<input
			{...props}
			type="range"
			min={min}
			max={max}
			value={value}
			className={className ? `range ${className}` : "range"}
			style={
				{
					...style,
					"--range-at": Math.min(1, Math.max(0, at)),
				} as CSSProperties
			}
		/>
	);
}
