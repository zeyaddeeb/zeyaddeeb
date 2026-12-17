import {
	boolean,
	index,
	jsonb,
	pgTable,
	text,
	timestamp,
} from "drizzle-orm/pg-core";

export const understudyItem = pgTable(
	"understudy_items",
	{
		id: text("id").primaryKey(),
		kind: text("kind").notNull(),
		title: text("title").notNull(),
		context: jsonb("context").notNull(),
		tools: jsonb("tools").notNull(),
		draft: jsonb("draft").notNull(),
		model: text("model").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
		receivedAt: timestamp("received_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		verdict: text("verdict"),
		final: jsonb("final"),
		note: text("note"),
		public: boolean("public").default(false).notNull(),
		decidedAt: timestamp("decided_at", { withTimezone: true }),
		ackedAt: timestamp("acked_at", { withTimezone: true }),
	},
	(table) => [
		index("understudy_items_queue").on(table.verdict, table.createdAt),
		index("understudy_items_public").on(table.public, table.decidedAt),
	],
);

export type UnderstudyItem = typeof understudyItem.$inferSelect;
