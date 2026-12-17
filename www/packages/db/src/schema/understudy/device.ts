import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const understudyDevice = pgTable("understudy_devices", {
	id: text("id")
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	name: text("name").notNull(),
	tokenHash: text("token_hash").notNull().unique(),
	createdAt: timestamp("created_at", { withTimezone: true })
		.defaultNow()
		.notNull(),
	lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
	revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export type UnderstudyDevice = typeof understudyDevice.$inferSelect;
