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
import {
  products,
  snookerTables,
  tableTypeRates,
  tableTypes,
  type ProductCategory,
} from "../src/db/schema.js";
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

// Fixed test fixtures, independent of scripts/seed.ts (which holds the club's real data).
const day = new Date("2000-01-01T00:00:00Z");
const types = await db
  .insert(tableTypes)
  .values([
    {
      name: "Royal",
      roundingStepMinutes: 1,
      roundingMode: "up",
      minChargeMinutes: 1,
      sortOrder: 1,
    },
    {
      name: "Medium",
      roundingStepMinutes: 1,
      roundingMode: "up",
      minChargeMinutes: 1,
      sortOrder: 2,
    },
  ])
  .returning();
const [royal, medium] = [
  types.find((t) => t.name === "Royal")!,
  types.find((t) => t.name === "Medium")!,
];
await db.insert(tableTypeRates).values([
  { tableTypeId: royal.id, ratePerHourPaise: 30_000, effectiveFrom: day },
  { tableTypeId: medium.id, ratePerHourPaise: 20_000, effectiveFrom: day },
]);
await db.insert(snookerTables).values([
  { name: "Table 1", tableTypeId: royal.id, sortOrder: 1 },
  { name: "Table 2", tableTypeId: royal.id, sortOrder: 2 },
  { name: "Table 3", tableTypeId: medium.id, sortOrder: 3 },
  { name: "Table 4", tableTypeId: medium.id, sortOrder: 4 },
]);
const P: [string, ProductCategory, string, number, number][] = [
  ["Water 1 L", "water", "bottle", 2_000, 1_200],
  ["Water 500 ml", "water", "bottle", 1_000, 600],
  ["Cola 250 ml", "cold_drink", "can", 4_000, 2_800],
  ["Lemon soda 250 ml", "cold_drink", "can", 4_000, 2_800],
  ["Energy drink", "cold_drink", "can", 12_500, 9_500],
  ["Cigarette (single)", "cigarette", "stick", 2_000, 1_500],
  ["Cigarette (pack of 10)", "cigarette", "pack", 18_000, 15_000],
  ["Chips", "other", "pack", 2_000, 1_400],
  ["Chalk", "other", "pc", 3_000, 1_500],
];
await db.insert(products).values(
  P.map(([name, category, unitLabel, sellingPricePaise, costPricePaise], i) => ({
    name,
    category,
    unitLabel,
    sellingPricePaise,
    costPricePaise,
    sortOrder: i + 1,
  })),
);

await pool.end();
console.log(`e2e database "${dbName}" ready`);
