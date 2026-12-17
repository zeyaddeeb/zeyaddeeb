import { sql } from "drizzle-orm";
import { db } from "./client";

try {
	await db.transaction(async (tx) => {
		await tx.execute(sql`CREATE TABLE IF NOT EXISTS auth_throttle (
			key text PRIMARY KEY,
			attempts integer NOT NULL,
			expires_at timestamptz NOT NULL
		)`);
		await tx.execute(sql`CREATE TABLE IF NOT EXISTS understudy_items (
			id text PRIMARY KEY,
			kind text NOT NULL,
			title text NOT NULL,
			context jsonb NOT NULL,
			tools jsonb NOT NULL,
			draft jsonb NOT NULL,
			model text NOT NULL,
			created_at timestamptz NOT NULL,
			received_at timestamptz NOT NULL DEFAULT now(),
			verdict text,
			final jsonb,
			note text,
			public boolean NOT NULL DEFAULT false,
			decided_at timestamptz,
			acked_at timestamptz
		)`);
		await tx.execute(sql`CREATE INDEX IF NOT EXISTS understudy_items_queue
			ON understudy_items USING btree (verdict, created_at)`);
		await tx.execute(sql`CREATE INDEX IF NOT EXISTS understudy_items_public
			ON understudy_items USING btree (public, decided_at)`);
		await tx.execute(sql`CREATE TABLE IF NOT EXISTS understudy_devices (
			id text PRIMARY KEY,
			name text NOT NULL,
			token_hash text NOT NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			last_seen_at timestamptz,
			revoked_at timestamptz,
			CONSTRAINT understudy_devices_token_hash_unique UNIQUE (token_hash)
		)`);
		await tx.execute(sql`CREATE TABLE IF NOT EXISTS understudy_status (
			id text PRIMARY KEY,
			snapshot jsonb NOT NULL,
			updated_at timestamptz NOT NULL DEFAULT now()
		)`);
	});
} finally {
	await db.$client.end();
}
