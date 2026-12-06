/**
 * Applies pending migrations from ./drizzle. Run as its own release step before deploying
 * the API (never automatically at container start).
 *   pnpm db:migrate                  (local, reads .env / .env.local)
 *   node dist/scripts/migrate.js     (inside the container)
 */
import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "../src/db/client.js";

const url = process.env.DB_URL;
if (!url) {
  console.error("DB_URL is required");
  process.exit(1);
}
// Say which database is about to change, so a wrong env file is noticed before it matters.
const target = new URL(url);
console.log(`Migrating ${target.hostname}:${target.port || "5432"}${target.pathname} …`);
const { db, pool } = createDb(url, 1);
try {
  await migrate(db, { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
  console.log("Migrations applied");
} catch (e) {
  console.error("Migration failed:", e);
  process.exitCode = 1;
} finally {
  await pool.end();
}
