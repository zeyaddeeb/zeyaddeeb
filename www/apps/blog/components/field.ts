const FRAME =
	"w-full border transition-colors focus:border-neutral-500 focus:outline-none aria-invalid:border-red-500/60";

const SIZES = {
	regular:
		"px-3 py-2.5 rounded-lg text-sm bg-neutral-900 border-neutral-800 text-neutral-100 placeholder:text-neutral-600",
	large:
		"px-4 py-3 rounded-lg bg-neutral-900 border-neutral-800 text-neutral-100",
	compact:
		"px-2 py-1 rounded text-sm bg-neutral-800 border-neutral-700 text-neutral-300",
};

export type FieldSize = keyof typeof SIZES;

export function fieldClass(size: FieldSize = "regular") {
	return `${FRAME} ${SIZES[size]}`;
}
