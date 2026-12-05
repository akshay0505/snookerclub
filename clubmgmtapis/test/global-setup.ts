import path from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "../src/db/client.js";

/** Wipes the test database and applies every migration from scratch. */
export default async function setup() {
  const url = process.env.TEST_DB_URL ?? "postgresql://snooker:snooker@localhost:5433/snooker_test";
  if (!/snooker_test|_test\b/.test(url))
    throw new Error(`Refusing to wipe a non-test database: ${url}`);
  const { db, pool } = createDb(url, 1);
  try {
    await db.execute(sql`drop schema if exists public cascade`);
    await db.execute(sql`drop schema if exists drizzle cascade`);
    await db.execute(sql`create schema public`);
    await migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../drizzle") });
  } finally {
    await pool.end();
  }
}
