import { jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const understudyStatus = pgTable("understudy_status", {
	id: text("id").primaryKey(),
	snapshot: jsonb("snapshot").notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.defaultNow()
		.notNull(),
});
