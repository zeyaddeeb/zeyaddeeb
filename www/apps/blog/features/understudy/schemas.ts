import { z } from "zod";

export const deviceForm = z.object({
	name: z
		.string()
		.trim()
		.min(1, "Name the machine")
		.max(60, "Keep it under 60 characters"),
});

export type DeviceForm = z.infer<typeof deviceForm>;

export const itemId = z.uuid();
