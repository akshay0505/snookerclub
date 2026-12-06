import { sql } from "drizzle-orm";
import request from "supertest";
import type { Express } from "express";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createDb } from "../src/db/client.js";
import * as schema from "../src/db/schema.js";
import type { Role } from "../src/db/schema.js";
import { createLogger } from "../src/lib/logger.js";
import { hashPassword } from "../src/modules/auth/passwords.js";
import { usersRepo } from "../src/modules/users/users.repo.js";

export const ORIGIN = "http://localhost:3000";
export const WEB_HEADERS = { Origin: ORIGIN, "X-Requested-With": "snooker-web" };
export const PASSWORD = "Green-Baize-147";

/** A clock tests can move forward. Business logic reads time only through it. */
export function testClock(start = new Date()) {
  let t = start.getTime();
  return {
    now: () => new Date(t),
    advanceMinutes(m: number) {
      t += m * 60_000;
    },
    advanceSeconds(s: number) {
      t += s * 1000;
    },
  };
}

export function setupTestApp() {
  const config = loadConfig();
  const { db, pool } = createDb(config.DB_URL, 5);
  const clock = testClock();
  const app = buildApp({ config, db, logger: createLogger("silent"), now: clock.now });
  return { app, db, pool, config, clock };
}

export type TestCtx = ReturnType<typeof setupTestApp>;

export async function resetDb(ctx: TestCtx) {
  await ctx.db.execute(
    sql`truncate credit_followups, cash_entries, day_closings, free_minute_usages, free_minute_lots, membership_plans, discounts, credit_ledger, stock_movements, stock_purchases, counter_order_items, counter_orders, payments, bill_lines, bills, session_items, session_segments, sessions, customers, products, snooker_tables, table_type_rates, table_types, idempotency_keys restart identity cascade`,
  );
  await ctx.db.execute(sql`alter sequence bill_number_seq restart with 1`);
  await ctx.db.execute(sql`truncate audit_logs, refresh_tokens restart identity cascade`);
  await ctx.db.execute(sql`update club_settings set updated_by = null`);
  await ctx.db.execute(sql`truncate users cascade`);
  await ctx.db.execute(
    sql`update club_settings set club_name = 'Snooker Club', timezone = 'Asia/Kolkata', business_day_cutoff_hour = 6, bill_prefix = 'SC', allow_negative_stock = true, opening_time = null, closing_time = null, credit_overdue_days = 15, credit_target_paise = null, insight_settings = '{}'::jsonb`,
  );
}

let hashed: Promise<string> | undefined;
export async function createUser(
  ctx: TestCtx,
  v: {
    username: string;
    role?: Role;
    name?: string;
    mustChangePassword?: boolean;
    isActive?: boolean;
  },
) {
  hashed ??= hashPassword(PASSWORD);
  const user = await usersRepo.insert(ctx.db, {
    name: v.name ?? v.username,
    username: v.username,
    role: v.role ?? "worker",
    passwordHash: await hashed,
    mustChangePassword: v.mustChangePassword ?? false,
    createdBy: null,
  });
  if (v.isActive === false) await usersRepo.update(ctx.db, user.id, { isActive: false });
  return user;
}

/** A cookie-keeping client that sends the headers a real browser on the web origin would. */
export function client(app: Express) {
  const agent = request.agent(app);
  return {
    agent,
    get: (path: string) => agent.get(path).set(WEB_HEADERS),
    post: (path: string, body?: object) =>
      agent
        .post(path)
        .set(WEB_HEADERS)
        .send(body ?? {}),
    patch: (path: string, body?: object) =>
      agent
        .patch(path)
        .set(WEB_HEADERS)
        .send(body ?? {}),
    put: (path: string, body?: object) =>
      agent
        .put(path)
        .set(WEB_HEADERS)
        .send(body ?? {}),
    delete: (path: string) => agent.delete(path).set(WEB_HEADERS),
    /** POST with an Idempotency-Key header. */
    postIdem: (path: string, key: string, body?: object) =>
      agent
        .post(path)
        .set(WEB_HEADERS)
        .set("Idempotency-Key", key)
        .send(body ?? {}),
  };
}

export async function loginAs(app: Express, username: string, password = PASSWORD) {
  const c = client(app);
  const res = await c.post("/api/v1/auth/login", { username, password });
  if (res.status !== 200)
    throw new Error(`login failed for ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  return c;
}

/** Parses Set-Cookie headers into { name: { value, attributes } }. */
export function cookiesOf(res: request.Response) {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  const out: Record<string, { value: string; attrs: string }> = {};
  for (const c of raw ?? []) {
    const [pair, ...rest] = c.split(";");
    const idx = pair!.indexOf("=");
    out[pair!.slice(0, idx)] = { value: pair!.slice(idx + 1), attrs: rest.join(";").toLowerCase() };
  }
  return out;
}

/**
 * Phase 1 masters: Royal ₹300/h and Medium ₹200/h (step 15, up, no minimum),
 * Table 1-2 Royal, Table 3-4 Medium, and two products. Rates start a day before the test clock.
 */
export async function seedMasters(ctx: TestCtx, opts: { minChargeMinutes?: number } = {}) {
  const day = new Date(ctx.clock.now().getTime() - 24 * 3_600_000);
  const [royal] = await ctx.db
    .insert(schema.tableTypes)
    .values({
      name: "Royal",
      roundingStepMinutes: 15,
      roundingMode: "up",
      minChargeMinutes: opts.minChargeMinutes ?? 0,
      sortOrder: 1,
    })
    .returning();
  const [medium] = await ctx.db
    .insert(schema.tableTypes)
    .values({
      name: "Medium",
      roundingStepMinutes: 15,
      roundingMode: "up",
      minChargeMinutes: opts.minChargeMinutes ?? 0,
      sortOrder: 2,
    })
    .returning();
  await ctx.db.insert(schema.tableTypeRates).values([
    { tableTypeId: royal!.id, ratePerHourPaise: 30_000, effectiveFrom: day },
    { tableTypeId: medium!.id, ratePerHourPaise: 20_000, effectiveFrom: day },
  ]);
  const tables = await ctx.db
    .insert(schema.snookerTables)
    .values([
      { name: "Table 1", tableTypeId: royal!.id, sortOrder: 1 },
      { name: "Table 2", tableTypeId: royal!.id, sortOrder: 2 },
      { name: "Table 3", tableTypeId: medium!.id, sortOrder: 3 },
      { name: "Table 4", tableTypeId: medium!.id, sortOrder: 4 },
    ])
    .returning();
  const [water, cola] = await ctx.db
    .insert(schema.products)
    .values([
      {
        name: "Water",
        category: "water",
        unitLabel: "bottle",
        sellingPricePaise: 2_000,
        costPricePaise: 1_200,
        sortOrder: 1,
      },
      {
        name: "Cola",
        category: "cold_drink",
        unitLabel: "can",
        sellingPricePaise: 4_000,
        costPricePaise: 2_800,
        sortOrder: 2,
      },
    ])
    .returning();
  const byName = (n: string) => tables.find((t) => t.name === n)!;
  return {
    royal: royal!,
    medium: medium!,
    t1: byName("Table 1"),
    t2: byName("Table 2"),
    t3: byName("Table 3"),
    t4: byName("Table 4"),
    water: water!,
    cola: cola!,
  };
}

let keyN = 0;
export const newKey = () => `test-key-${Date.now()}-${++keyN}`;
