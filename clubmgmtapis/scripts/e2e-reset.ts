/**
 * Prepares a throwaway database for the Playwright end-to-end tests:
 * creates it if needed, wipes it, migrates, and adds one admin (e2e-admin).
 * Refuses to run against any database whose name does not end in "_e2e".
 */
import path from "node:path";
import pg from "pg";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "../src/db/client.js";
import { hashPassword } from "../src/modules/auth/passwords.js";
import { usersRepo } from "../src/modules/users/users.repo.js";

const url = new URL(process.env.DB_URL ?? "");
const dbName = url.pathname.slice(1);
if (!dbName.endsWith("_e2e")) {
  console.error(`Refusing to reset non-e2e database "${dbName}"`);
  process.exit(1);
}

const admin = new URL(url);
admin.pathname = "/postgres";
const c = new pg.Client({ connectionString: admin.toString() });
await c.connect();
const exists = await c.query("select 1 from pg_database where datname = $1", [dbName]);
if (!exists.rowCount) await c.query(`create database "${dbName}"`);
await c.end();

const { db, pool } = createDb(url.toString(), 1);
await db.execute(sql`drop schema if exists public cascade`);
await db.execute(sql`drop schema if exists drizzle cascade`);
await db.execute(sql`create schema public`);
await migrate(db, { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
await usersRepo.insert(db, {
  name: "E2E Admin",
  username: "e2e-admin",
  role: "admin",
  passwordHash: await hashPassword(process.env.E2E_ADMIN_PASSWORD ?? "Green-Baize-147"),
  mustChangePassword: false,
  createdBy: null,
});
await pool.end();
console.log(`e2e database "${dbName}" ready`);
